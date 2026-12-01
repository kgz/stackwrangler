#!/usr/bin/env bash
# #690: cold-start REPORT includes Init Duration; Billed Duration includes it;
# warm invoke has no Init Duration.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
export AWS_ACCESS_KEY_ID="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
export AWS_SECRET_ACCESS_KEY="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
export AWS_DEFAULT_REGION="$REGION"
unset AWS_PROFILE AWS_SESSION_TOKEN || true

TS="$(date +%s)"
ROLE_NAME="awsbox-lambda-initd-${TS}"
ROLE_ARN="arn:aws:iam::000000000000:role/${ROLE_NAME}"
FN="awsbox-initd-${TS}"
ZIP_DIR="$ROOT/.awsbox/lambda-initd-${TS}"
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'

aws() { command aws --endpoint-url "$EP" --region "$REGION" "$@"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

decode_log() {
	local b64="$1"
	printf '%s' "$b64" | base64 -d 2>/dev/null || printf '%s' "$b64" | base64 --decode
}

cleanup() {
	aws lambda delete-function --function-name "$FN" >/dev/null 2>&1 || true
	aws iam delete-role --role-name "$ROLE_NAME" >/dev/null 2>&1 || true
	rm -rf "$ZIP_DIR" >/dev/null 2>&1 || true
}
trap cleanup EXIT

mkdir -p "$ZIP_DIR"
python3 - <<'PY' "$ZIP_DIR"
import sys, zipfile
from pathlib import Path
d = Path(sys.argv[1])
code = b"""exports.handler = async () => ({ ok: true });\n"""
with zipfile.ZipFile(d / "fn.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:
    z.writestr("index.js", code)
PY

aws iam create-role --role-name "$ROLE_NAME" --assume-role-policy-document "$TRUST" >/dev/null
aws lambda create-function \
	--function-name "$FN" \
	--runtime nodejs18.x \
	--role "$ROLE_ARN" \
	--handler index.handler \
	--memory-size 128 \
	--timeout 10 \
	--zip-file "fileb://${ZIP_DIR}/fn.zip" >/dev/null

state=""
for _ in $(seq 1 60); do
	state="$(
		aws lambda get-function --function-name "$FN" \
			--query 'Configuration.State' --output text 2>/dev/null || echo Pending
	)"
	[[ "$state" == "Active" ]] && break
	sleep 2
done
[[ "$state" == "Active" ]] || fail "$FN never Active (state=${state})"

# --- cold start: first invoke must carry Init Duration ---
aws lambda invoke \
	--function-name "$FN" \
	--payload '{}' \
	--cli-binary-format raw-in-base64-out \
	--log-type Tail \
	"$ZIP_DIR/cold-out.json" >"$ZIP_DIR/cold-invoke.json"

LOG_B64="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("LogResult") or "")' "$ZIP_DIR/cold-invoke.json")"
[[ -n "$LOG_B64" ]] || fail "missing LogResult on cold invoke"
COLD_REPORT="$(decode_log "$LOG_B64")"
echo "$COLD_REPORT" | grep -q 'REPORT RequestId:' || fail "no REPORT in cold LogResult: $COLD_REPORT"
echo "$COLD_REPORT" | grep -q 'Init Duration:' || fail "cold REPORT missing Init Duration: $COLD_REPORT"

INIT_MS="$(echo "$COLD_REPORT" | sed -n 's/.*Init Duration: \([0-9][0-9]*\.[0-9][0-9]*\) ms.*/\1/p' | tail -1)"
[[ -n "$INIT_MS" ]] || fail "could not parse Init Duration: $COLD_REPORT"
python3 -c "v=float('$INIT_MS'); assert v > 0, v" || fail "Init Duration=${INIT_MS} want >0"

BILLED="$(echo "$COLD_REPORT" | sed -n 's/.*Billed Duration: \([0-9][0-9]*\) ms.*/\1/p' | tail -1)"
[[ -n "$BILLED" ]] || fail "no Billed Duration in cold REPORT: $COLD_REPORT"
python3 -c "billed=int('$BILLED'); init=float('$INIT_MS'); assert billed >= int(init) or billed >= __import__('math').ceil(init), (billed, init)" \
	|| fail "Billed Duration=${BILLED} does not include Init Duration=${INIT_MS}: $COLD_REPORT"

echo "OK: cold REPORT Init Duration=${INIT_MS} ms; Billed Duration=${BILLED} ms"

# --- warm: second invoke must not include Init Duration ---
aws lambda invoke \
	--function-name "$FN" \
	--payload '{}' \
	--cli-binary-format raw-in-base64-out \
	--log-type Tail \
	"$ZIP_DIR/warm-out.json" >"$ZIP_DIR/warm-invoke.json"

WARM_B64="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("LogResult") or "")' "$ZIP_DIR/warm-invoke.json")"
[[ -n "$WARM_B64" ]] || fail "missing LogResult on warm invoke"
WARM_REPORT="$(decode_log "$WARM_B64")"
echo "$WARM_REPORT" | grep -q 'REPORT RequestId:' || fail "no REPORT in warm LogResult: $WARM_REPORT"
if echo "$WARM_REPORT" | grep -q 'Init Duration:'; then
	fail "warm REPORT unexpectedly has Init Duration: $WARM_REPORT"
fi
echo "OK: warm REPORT has no Init Duration"

echo "OK: lambda-init-duration-smoke (#690)"
