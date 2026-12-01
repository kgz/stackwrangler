#!/usr/bin/env bash
# #326: Narrow WAFv2 ByteMatch on associated API GW stage → 403 Forbidden.
# Rate / managed rule groups are not evaluated (docs/waf.md).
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
TS="$(date +%s)"
ACL_NAME="awsbox-waf-eval-${TS}"
API_NAME="awsbox-waf-eval-api-${TS}"
STAGE="prod"
KEEP="${AWSBOX_WAF_EVAL_KEEP:-0}"
API_ID=""
ACL_ARN=""
ACL_ID=""
LOCK=""

aws() { command aws --endpoint-url "$EP" --region "$REGION" "$@"; }

fail() { echo "FAIL: $*" >&2; exit 1; }

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	[[ -n "$ACL_ARN" && -n "$API_ID" ]] && \
		aws wafv2 disassociate-web-acl \
			--resource-arn "arn:aws:apigateway:${REGION}::/restapis/${API_ID}/stages/${STAGE}" \
			>/dev/null 2>&1 || true
	if [[ -n "$ACL_NAME" && -n "$ACL_ID" && -n "$LOCK" ]]; then
		aws wafv2 delete-web-acl --name "$ACL_NAME" --scope REGIONAL --id "$ACL_ID" --lock-token "$LOCK" \
			>/dev/null 2>&1 || true
	fi
	[[ -n "$API_ID" ]] && aws apigateway delete-rest-api --rest-api-id "$API_ID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

API_ID="$(aws apigateway create-rest-api --name "$API_NAME" --query id --output text)"
ROOT_ID="$(aws apigateway get-resources --rest-api-id "$API_ID" --query 'items[0].id' --output text)"
aws apigateway put-method --rest-api-id "$API_ID" --resource-id "$ROOT_ID" --http-method GET \
	--authorization-type NONE >/dev/null
aws apigateway put-integration --rest-api-id "$API_ID" --resource-id "$ROOT_ID" --http-method GET \
	--type MOCK --request-templates '{"application/json":"{\"statusCode\":200}"}' >/dev/null
aws apigateway put-method-response --rest-api-id "$API_ID" --resource-id "$ROOT_ID" \
	--http-method GET --status-code 200 >/dev/null
aws apigateway put-integration-response --rest-api-id "$API_ID" --resource-id "$ROOT_ID" \
	--http-method GET --status-code 200 --selection-pattern '' >/dev/null
aws apigateway create-deployment --rest-api-id "$API_ID" --stage-name "$STAGE" >/dev/null
STAGE_ARN="arn:aws:apigateway:${REGION}::/restapis/${API_ID}/stages/${STAGE}"
BASE="${EP}/restapis/${API_ID}/${STAGE}/_user_request_"

RULES_FILE="${TMPDIR:-/tmp}/awsbox-waf-eval-rules-$$.json"
cat >"$RULES_FILE" <<'EOF'
[
  {
    "Name": "BlockHeader",
    "Priority": 0,
    "Action": {"Block": {}},
    "VisibilityConfig": {
      "SampledRequestsEnabled": true,
      "CloudWatchMetricsEnabled": true,
      "MetricName": "BlockHeader"
    },
    "Statement": {
      "ByteMatchStatement": {
        "SearchString": "YmxvY2ttZQ==",
        "FieldToMatch": {"SingleHeader": {"Name": "x-waf-test"}},
        "TextTransformations": [{"Priority": 0, "Type": "NONE"}],
        "PositionalConstraint": "CONTAINS"
      }
    }
  },
  {
    "Name": "RateSkipped",
    "Priority": 1,
    "Action": {"Block": {}},
    "VisibilityConfig": {
      "SampledRequestsEnabled": true,
      "CloudWatchMetricsEnabled": true,
      "MetricName": "RateSkipped"
    },
    "Statement": {
      "RateBasedStatement": {
        "Limit": 10,
        "AggregateKeyType": "IP"
      }
    }
  }
]
EOF

CREATE="$(aws wafv2 create-web-acl \
	--name "$ACL_NAME" \
	--scope REGIONAL \
	--default-action Allow={} \
	--visibility-config SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName="${ACL_NAME}" \
	--rules "file://${RULES_FILE}" \
	--description "awsbox waf rule-eval smoke" \
	--output json)"
rm -f "$RULES_FILE"
ACL_ARN="$(echo "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["Summary"]["ARN"])')"
ACL_ID="$(echo "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["Summary"]["Id"])')"
LOCK="$(echo "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["Summary"]["LockToken"])')"

aws wafv2 associate-web-acl --web-acl-arn "$ACL_ARN" --resource-arn "$STAGE_ARN" >/dev/null

ALLOW_CODE="$(curl -sS -o /tmp/awsbox-waf-eval-allow-$$.body -w '%{http_code}' "${BASE}/")"
ALLOW_BODY="$(cat /tmp/awsbox-waf-eval-allow-$$.body)"
rm -f /tmp/awsbox-waf-eval-allow-$$.body
[[ "$ALLOW_CODE" == "200" ]] || fail "allow path expected 200 got ${ALLOW_CODE} body=${ALLOW_BODY}"

BLOCK_CODE="$(curl -sS -o /tmp/awsbox-waf-eval-block-$$.body -w '%{http_code}' \
	-H 'x-waf-test: please-blockme-now' "${BASE}/")"
BLOCK_BODY="$(cat /tmp/awsbox-waf-eval-block-$$.body)"
rm -f /tmp/awsbox-waf-eval-block-$$.body
[[ "$BLOCK_CODE" == "403" ]] || fail "block path expected 403 got ${BLOCK_CODE} body=${BLOCK_BODY}"
echo "$BLOCK_BODY" | python3 -c '
import json,sys
body=json.load(sys.stdin)
msg=(body.get("message") or body.get("Message") or "").lower()
if "forbidden" not in msg and "waf" not in msg:
    raise SystemExit(f"FAIL: unexpected 403 body: {body}")
'

# RateBasedStatement is skipped — many rapid allows must not 403 from that rule alone
for _ in 1 2 3 4 5; do
	code="$(curl -sS -o /dev/null -w '%{http_code}' "${BASE}/")"
	[[ "$code" == "200" ]] || fail "rate-skip path expected 200 got ${code}"
done

LOCK="$(aws wafv2 get-web-acl --name "$ACL_NAME" --scope REGIONAL --id "$ACL_ID" \
	--query 'LockToken' --output text)"

echo "OK: wafv2 ByteMatch header block → 403 (${ACL_NAME})"
echo "OK: allow without match → 200; RateBasedStatement skipped"
