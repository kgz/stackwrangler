#!/usr/bin/env bash
# Core Mode (#831): single-container first-run — no sock / host net / ~/.aws.
# Docs: docs/docker-install.md
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

TAG="${STACKWRANGLER_SMOKE_TAG:-local}"
NAME="${STACKWRANGLER_CORE_SMOKE_NAME:-sw-core-mode-smoke}"
# High ports — avoid shared LocalEmu / console on this machine.
HOST_API="${STACKWRANGLER_CORE_SMOKE_API_PORT:-14566}"
HOST_CONSOLE="${STACKWRANGLER_CORE_SMOKE_CONSOLE_PORT:-13000}"
AWS_PROBE_HOME="${STACKWRANGLER_CORE_SMOKE_AWS_HOME:-$(mktemp -d /tmp/sw-core-aws.XXXXXX)}"
IMAGE="stackwrangler:${TAG}"

cleanup() {
	docker rm -f "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [[ "${STACKWRANGLER_SMOKE_SKIP_BUILD:-0}" != "1" ]]; then
	"$ROOT/bin/build-release-images.sh" --tag "$TAG"
fi

cleanup
mkdir -p "$AWS_PROBE_HOME"
# Snapshot: Core Mode must not mutate host ~/.aws-shaped dirs we pass nothing to.
before_creds="$(find "$AWS_PROBE_HOME" -type f 2>/dev/null | sort | tr '\n' ' ')"

docker run -d --name "$NAME" \
	-p "${HOST_API}:4566" \
	-p "${HOST_CONSOLE}:3000" \
	"$IMAGE"

echo "waiting for Core Mode LocalEmu on :${HOST_API}…"
ok=0
for _ in $(seq 1 60); do
	code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:${HOST_API}/" || true)"
	if [[ "$code" =~ ^[12345][0-9][0-9]$ ]]; then
		ok=1
		break
	fi
	sleep 2
done
[[ "$ok" -eq 1 ]] || {
	echo "FAIL: LocalEmu not healthy on :${HOST_API} (last http ${code:-none})" >&2
	docker logs "$NAME" 2>&1 | tail -80 >&2 || true
	exit 1
}

export AWS_ACCESS_KEY_ID=stackwrangler
export AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler
export AWS_DEFAULT_REGION=us-east-1
export AWS_ENDPOINT_URL="http://127.0.0.1:${HOST_API}"
# Ensure CLI does not pick up a profile from the real home.
export AWS_SHARED_CREDENTIALS_FILE="${AWS_PROBE_HOME}/credentials"
export AWS_CONFIG_FILE="${AWS_PROBE_HOME}/config"
unset AWS_PROFILE || true

aws sts get-caller-identity >/dev/null
aws s3 ls >/dev/null

# IAM deny path still fails closed (same shape as smokes/security/iam-access-denied.sh).
USER="core-denied-$$"
POLICY_NAME="CoreDenyS3List-$$"
POLICY_DOC="$(mktemp /tmp/core-deny-XXXXXX.json)"
cat >"$POLICY_DOC" <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyListBuckets",
      "Effect": "Deny",
      "Action": "s3:ListAllMyBuckets",
      "Resource": "*"
    }
  ]
}
EOF
cleanup_iam() {
	rm -f "$POLICY_DOC"
	aws iam delete-access-key --user-name "$USER" --access-key-id "${DENIED_KEY:-}" 2>/dev/null || true
	aws iam detach-user-policy --user-name "$USER" --policy-arn "${POLICY_ARN:-}" 2>/dev/null || true
	aws iam delete-user --user-name "$USER" 2>/dev/null || true
	aws iam delete-policy --policy-arn "${POLICY_ARN:-}" 2>/dev/null || true
}
trap 'cleanup_iam; cleanup' EXIT

aws iam create-user --user-name "$USER" >/dev/null
POLICY_ARN="$(
	aws iam create-policy --policy-name "$POLICY_NAME" \
		--policy-document "file://${POLICY_DOC}" \
		--query 'Policy.Arn' --output text
)"
aws iam attach-user-policy --user-name "$USER" --policy-arn "$POLICY_ARN" >/dev/null
KEYS_JSON="$(aws iam create-access-key --user-name "$USER" --output json)"
DENIED_KEY="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["AccessKey"]["AccessKeyId"])' <<<"$KEYS_JSON")"
DENIED_SECRET="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["AccessKey"]["SecretAccessKey"])' <<<"$KEYS_JSON")"

set +e
OUT="$(
	AWS_ACCESS_KEY_ID="$DENIED_KEY" AWS_SECRET_ACCESS_KEY="$DENIED_SECRET" \
		aws s3 ls 2>&1
)"
RC=$?
set -e
if [[ "$RC" -eq 0 ]]; then
	echo "FAIL: expected AccessDenied, s3 ls succeeded" >&2
	echo "$OUT" >&2
	exit 1
fi
echo "$OUT" | grep -qiE 'AccessDenied|not authorized|ExplicitDeny|UnauthorizedOperation' || {
	echo "FAIL: expected AccessDenied in output:" >&2
	echo "$OUT" >&2
	exit 1
}

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${HOST_CONSOLE}/" || true)"
[[ "$code" =~ ^[23][0-9][0-9]$ ]] || {
	echo "FAIL: console HTTP ${code} at :${HOST_CONSOLE}" >&2
	exit 1
}

after_creds="$(find "$AWS_PROBE_HOME" -type f 2>/dev/null | sort | tr '\n' ' ')"
[[ "$before_creds" == "$after_creds" ]] || {
	echo "FAIL: Core Mode wrote files under probe AWS home: before='${before_creds}' after='${after_creds}'" >&2
	exit 1
}

# env helper prints exports (no daemon)
env_out="$(docker run --rm "$IMAGE" env)"
printf '%s\n' "$env_out" | grep -q 'AWS_ENDPOINT_URL=' || {
	echo "FAIL: env helper missing AWS_ENDPOINT_URL" >&2
	exit 1
}

echo "OK docker-core-mode-smoke (sts + IAM deny + console :${HOST_CONSOLE} + no ~/.aws write)"
