#!/usr/bin/env bash
# Dual-target: Lambda cold REPORT includes Init Duration; warm omits it (#690).
#
# Source (AWS):
#   https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs.html
#   — REPORT lines include "Init Duration" for the first invoke in a new execution
#     environment; subsequent warm invokes omit it. Billed Duration covers init.
# Source (local): docs/test-paths.md · issue #690
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup

TS="$(date +%s)"
ROLE_NAME="sw-parity-lambda-initd-${TS}"
FN="sw-parity-initd-${TS}"
WORK="${TMPDIR:-/tmp}/sw-parity-lambda-initd-$$"
mkdir -p "$WORK"
on_cleanup "rm -rf '$WORK'"
on_cleanup "aws lambda delete-function --function-name '$FN'"
on_cleanup "aws iam delete-role --role-name '$ROLE_NAME'"

ROLE_ARN="arn:aws:iam::${PARITY_ACCOUNT}:role/${ROLE_NAME}"
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'

decode_log() {
	local b64="$1"
	printf '%s' "$b64" | base64 -d 2>/dev/null || printf '%s' "$b64" | base64 --decode
}

python3 - <<'PY' "$WORK"
import sys, zipfile
from pathlib import Path
d = Path(sys.argv[1])
code = b"exports.handler = async () => ({ ok: true });\n"
with zipfile.ZipFile(d / "fn.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:
    z.writestr("index.js", code)
PY

aws iam create-role --role-name "$ROLE_NAME" --assume-role-policy-document "$TRUST" >/dev/null
parity_wait_iam 15

created=0
for _ in $(seq 1 12); do
	if aws lambda create-function \
		--function-name "$FN" \
		--runtime nodejs18.x \
		--role "$ROLE_ARN" \
		--handler index.handler \
		--memory-size 128 \
		--timeout 10 \
		--zip-file "fileb://${WORK}/fn.zip" >/dev/null 2>"$WORK/create.err"; then
		created=1
		break
	fi
	if ! grep -qi 'cannot be assumed' "$WORK/create.err"; then
		cat "$WORK/create.err" >&2
		parity_die "create-function failed"
	fi
	sleep 5
done
[[ "$created" -eq 1 ]] || parity_die "create-function: role never assumable: $(cat "$WORK/create.err")"

state=""
for _ in $(seq 1 90); do
	state="$(
		aws lambda get-function --function-name "$FN" \
			--query 'Configuration.State' --output text 2>/dev/null || echo Pending
	)"
	[[ "$state" == "Active" ]] && break
	sleep 2
done
[[ "$state" == "Active" ]] || parity_die "$FN never Active (state=${state})"

aws lambda invoke \
	--function-name "$FN" \
	--payload '{}' \
	--cli-binary-format raw-in-base64-out \
	--log-type Tail \
	"$WORK/cold-out.json" >"$WORK/cold-invoke.json"

LOG_B64="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("LogResult") or "")' "$WORK/cold-invoke.json")"
[[ -n "$LOG_B64" ]] || parity_die "missing LogResult on cold invoke"
COLD_REPORT="$(decode_log "$LOG_B64")"
echo "$COLD_REPORT" | grep -q 'REPORT RequestId:' || parity_die "no REPORT in cold LogResult: $COLD_REPORT"
echo "$COLD_REPORT" | grep -q 'Init Duration:' || parity_die "cold REPORT missing Init Duration: $COLD_REPORT"

INIT_MS="$(echo "$COLD_REPORT" | sed -n 's/.*Init Duration: \([0-9][0-9]*\.[0-9][0-9]*\) ms.*/\1/p' | tail -1)"
[[ -n "$INIT_MS" ]] || parity_die "could not parse Init Duration: $COLD_REPORT"
python3 -c "v=float('$INIT_MS'); assert v > 0, v" || parity_die "Init Duration=${INIT_MS} want >0"

BILLED="$(echo "$COLD_REPORT" | sed -n 's/.*Billed Duration: \([0-9][0-9]*\) ms.*/\1/p' | tail -1)"
[[ -n "$BILLED" ]] || parity_die "no Billed Duration in cold REPORT: $COLD_REPORT"
python3 -c "billed=int('$BILLED'); init=float('$INIT_MS'); assert billed >= int(init) or billed >= __import__('math').ceil(init), (billed, init)" \
	|| parity_die "Billed Duration=${BILLED} does not include Init Duration=${INIT_MS}: $COLD_REPORT"

parity_pass "cold REPORT Init Duration=${INIT_MS} ms; Billed Duration=${BILLED} ms"

aws lambda invoke \
	--function-name "$FN" \
	--payload '{}' \
	--cli-binary-format raw-in-base64-out \
	--log-type Tail \
	"$WORK/warm-out.json" >"$WORK/warm-invoke.json"

WARM_B64="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("LogResult") or "")' "$WORK/warm-invoke.json")"
[[ -n "$WARM_B64" ]] || parity_die "missing LogResult on warm invoke"
WARM_REPORT="$(decode_log "$WARM_B64")"
echo "$WARM_REPORT" | grep -q 'REPORT RequestId:' || parity_die "no REPORT in warm LogResult: $WARM_REPORT"
if echo "$WARM_REPORT" | grep -q 'Init Duration:'; then
	parity_die "warm REPORT unexpectedly has Init Duration: $WARM_REPORT"
fi
parity_pass "warm REPORT has no Init Duration"
