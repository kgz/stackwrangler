#!/usr/bin/env bash
# Offline self-test for parity-common.sh leftover lookups (no stack, no AWS).
# A failing describe (closed endpoint, expired creds, persistent throttling) must
# fail the leftover check — never report "no leftovers".
#   ./smokes/parity/lib/parity-common-selftest.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
FAILS=0

ok() { echo "ok   $*"; }
bad() {
	echo "FAIL $*" >&2
	FAILS=$((FAILS + 1))
}

# Run a snippet with the lib sourced against a local target whose endpoint does not resolve.
in_lib() {
	PARITY_TARGET=local ROOT="$ROOT" AWS_RETRY_MODE=standard AWS_MAX_ATTEMPTS=1 AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=y \
		PARITY_LOOKUP_THROTTLE_SLEEP=0 bash -c '
set -euo pipefail
source "$ROOT/smokes/parity/lib/parity-common.sh"
PARITY_EP=http://parity-selftest.invalid:4566
PARITY_REGION=us-east-1
PARITY_RUN_ID=sw-par-selftest
'"$1"
}

echo "==> unreachable endpoint: tag leftovers must fail"
set +e
OUT="$(in_lib 'parity_ec2_tag_leftovers' 2>&1)"
RC=$?
set -e
[[ "$RC" -ne 0 && "$OUT" == *"LOOKUP FAILED"* && "$OUT" == *"sw-parity-run=sw-par-selftest"* ]] \
	&& ok "parity_ec2_tag_leftovers rc=${RC} with LOOKUP FAILED + run tag" \
	|| bad "parity_ec2_tag_leftovers rc=${RC} out=${OUT}"

echo "==> unreachable endpoint: EIP baseline refuses to proceed"
set +e
OUT="$(in_lib 'parity_eip_snapshot; echo SNAPSHOT_OK' 2>&1)"
RC=$?
set -e
[[ "$RC" -ne 0 && "$OUT" != *SNAPSHOT_OK* ]] && ok "parity_eip_snapshot dies (rc=${RC})" || bad "eip snapshot rc=${RC} out=${OUT}"

echo "==> unreachable endpoint: run_cleanup fails the run instead of printing OK"
set +e
OUT="$(in_lib 'trap run_cleanup EXIT
lo() { local bad=0; parity_ec2_tag_leftovers || bad=1; parity_eip_leftovers || bad=1; return "$bad"; }
PARITY_LEFTOVER_CHECK=lo
exit 0' 2>&1)"
RC=$?
set -e
[[ "$RC" -eq 1 && "$OUT" == *"FAIL: LEFTOVER"* && "$OUT" != *"OK: no leftovers"* ]] \
	&& ok "run_cleanup rc=1 on lookup failure" || bad "run_cleanup rc=${RC} out=${OUT}"

# Stubbed aws: AWS_STUB selects the behaviour; THROTTLE_LEFT counts down in a file.
STUB='
aws() {
	case "$AWS_STUB" in
	notfound) echo "An error occurred (LoadBalancerNotFound) when calling DescribeLoadBalancers" >&2; return 254 ;;
	nosuch) echo "An error occurred (NoSuchEntity) when calling GetRole" >&2; return 254 ;;
	none) echo None ;;
	expired) echo "An error occurred (ExpiredToken) when calling DescribeVpcs: token expired" >&2; return 254 ;;
	throttle-then-ok)
		local n; n="$(cat "$THROTTLE_FILE")"
		if [[ "$n" -gt 0 ]]; then
			echo $((n - 1)) >"$THROTTLE_FILE"
			echo "An error occurred (Throttling) when calling DescribeInstances: Rate exceeded" >&2
			return 254
		fi
		echo i-abc ;;
	throttle) echo "An error occurred (RequestLimitExceeded) when calling DescribeVolumes" >&2; return 254 ;;
	esac
}
'

lookup_case() {
	local stub="$1" want_rc="$2" want_out="$3" label="$4" rc out tf
	tf="$(mktemp)"
	echo 2 >"$tf"
	set +e
	out="$(AWS_STUB="$stub" THROTTLE_FILE="$tf" in_lib "${STUB}"'
rc=0; v="$(parity_lookup probe aws x)" || rc=$?; echo "OUT=${v}"; exit "$rc"' 2>/dev/null)"
	rc=$?
	set -e
	rm -f "$tf"
	if [[ "$rc" == "$want_rc" && "$out" == "OUT=${want_out}" ]]; then
		ok "$label (rc=${rc})"
	else
		bad "$label: rc=${rc} out='${out}' want rc=${want_rc} out='OUT=${want_out}'"
	fi
}

echo "==> parity_lookup classification (stubbed aws)"
lookup_case notfound 0 "" "LoadBalancerNotFound → empty, not an error"
lookup_case nosuch 0 "" "NoSuchEntity → empty, not an error"
lookup_case none 0 "" "None output → empty"
lookup_case expired 2 "" "ExpiredToken → LOOKUP FAILED"
lookup_case throttle-then-ok 0 "i-abc" "Throttling retried then succeeds"
lookup_case throttle 2 "" "persistent RequestLimitExceeded → LOOKUP FAILED"

if [[ "$FAILS" -ne 0 ]]; then
	echo "parity-common self-test: ${FAILS} failure(s)" >&2
	exit 1
fi
echo "OK parity-common self-test"
