# shellcheck shell=bash
# Source from local smokes / local side of parity scripts.
# Hard-isolates the process from host ~/.aws so a missing --endpoint-url
# cannot create resources in a real account.
#
# Credential resolve + AWSBOX_* mirror: bin/stackwrangler-env.sh
# (STACKWRANGLER_* wins when both set; AWSBOX-only .env still works).
#
# Usage (near top of smoke, after ROOT=):
#   # shellcheck disable=SC1091
#   source "$ROOT/smokes/lib/local-emu-env.sh"
#
# Optional: STACKWRANGLER_ALLOW_REAL_AWS=1 (or AWSBOX_ALLOW_REAL_AWS=1) skips
# the guard (real-side parity only).

if [[ "${STACKWRANGLER_ALLOW_REAL_AWS:-${AWSBOX_ALLOW_REAL_AWS:-0}}" == "1" ]]; then
	return 0 2>/dev/null || exit 0
fi

_sw_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="${ROOT:-$_sw_root}"
STACKWRANGLER_ENV_DEFER=1
# shellcheck disable=SC1091
source "$ROOT/bin/stackwrangler-env.sh"
stackwrangler_apply_defaults

_ep_host="$(python3 -c 'import sys; from urllib.parse import urlparse; print(urlparse(sys.argv[1]).hostname or "")' "${AWSBOX_IAM_ENDPOINT}")"
case "$_ep_host" in
	127.0.0.1|localhost|::1|host.docker.internal) ;;
	*)
		echo "FATAL: refusing local smoke — STACKWRANGLER_IAM_ENDPOINT / AWSBOX_IAM_ENDPOINT host must be loopback (got '${AWSBOX_IAM_ENDPOINT}')." >&2
		echo "This guard exists so smokes never talk to real AWS by accident." >&2
		exit 2
		;;
esac

# Drop every credential-chain input that could reach a real account via ~/.aws.
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
unset AWS_PROFILE AWS_DEFAULT_PROFILE AWS_PROFILE_REGION
unset AWS_WEB_IDENTITY_TOKEN_FILE AWS_ROLE_ARN AWS_ROLE_SESSION_NAME
unset AWS_CONTAINER_CREDENTIALS_RELATIVE_URI AWS_CONTAINER_CREDENTIALS_FULL_URI
export AWS_EC2_METADATA_DISABLED=true
# Env keys win over shared files; point shared files at nowhere so profile local cannot resurrect.
export AWS_CONFIG_FILE=/dev/null
export AWS_SHARED_CREDENTIALS_FILE=/dev/null

export AWS_ACCESS_KEY_ID="$AWSBOX_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$AWSBOX_SECRET_KEY"
export AWS_DEFAULT_REGION="$AWSBOX_REGION"
# Do not export AWS_ENDPOINT_URL globally — S3 smokes need :8333 vs IAM :4566.
# Callers must pass --endpoint-url explicitly (existing pattern).

# Real IAM access keys always look like AKIA… / ASIA…. Local root keys must not.
case "$AWS_ACCESS_KEY_ID" in
	AKIA*|ASIA*)
		echo "FATAL: refusing local smoke — access key '${AWS_ACCESS_KEY_ID:0:8}…' looks like a real AWS key." >&2
		echo "Use STACKWRANGLER_ACCESS_KEY from .env (e.g. stackwrangler), not ~/.aws." >&2
		exit 2
		;;
esac

# RDS Describe Address (#846): host.docker.internal from API; host CLI dials loopback.
rds_endpoint_ready() {
	case "${1:-}" in
	localhost | 127.0.0.1 | host.docker.internal) return 0 ;;
	*) return 1 ;;
	esac
}

rds_host_dial() {
	case "${1:-}" in
	localhost | 127.0.0.1 | host.docker.internal) echo "127.0.0.1" ;;
	*rds.amazonaws.com) echo "127.0.0.1" ;;
	*) echo "${1:-127.0.0.1}" ;;
	esac
}

# First host-bindable TCP port >= $1, stepping by 2. Pinned RDS ports must not
# sit at N+1 of another published port: IDE port-forwarders (VS Code / Cursor
# remote on WSL mirrored networking) fall back to N+1 when N is already taken
# (#1014).
rds_free_host_port() {
	local port="${1:?start port}"
	local _
	for _ in $(seq 1 200); do
		if python3 - "$port" <<'PY' 2>/dev/null; then
import socket, sys
s = socket.socket()
try:
    s.bind(("0.0.0.0", int(sys.argv[1])))
finally:
    s.close()
PY
			echo "$port"
			return 0
		fi
		port=$((port + 2))
	done
	echo "FAIL: no free host port from ${1}" >&2
	return 1
}

unset _sw_root _ep_host
