#!/usr/bin/env bash
# Dual-target: WAFv2 ByteMatchStatement on associated API GW REST stage → 403 (#326).
#
# Source (AWS):
#   https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-byte-match.html
#   — ByteMatch inspects headers/body/URI; Block action denies the request.
#   https://docs.aws.amazon.com/waf/latest/developerguide/waf-chapter.html
#   — REGIONAL WebACL associated with API Gateway stage is evaluated on invoke.
# Source (local limits): docs/waf.md — rate/managed/ALB edge not evaluated locally.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup

TS="$(date +%s)"
ACL_NAME="sw-parity-waf-eval-${TS}"
API_NAME="sw-parity-waf-eval-api-${TS}"
STAGE="prod"
API_ID=""
ACL_ARN=""
ACL_ID=""
LOCK=""
RULES_FILE="${TMPDIR:-/tmp}/sw-parity-waf-eval-rules-$$.json"

on_cleanup "rm -f '$RULES_FILE'"
on_cleanup '[[ -n "$ACL_ARN" && -n "$API_ID" ]] && aws wafv2 disassociate-web-acl --resource-arn "arn:aws:apigateway:${PARITY_REGION}::/restapis/${API_ID}/stages/${STAGE}"'
on_cleanup '[[ -n "$ACL_NAME" && -n "$ACL_ID" && -n "$LOCK" ]] && aws wafv2 delete-web-acl --name "$ACL_NAME" --scope REGIONAL --id "$ACL_ID" --lock-token "$LOCK"'
on_cleanup '[[ -n "$API_ID" ]] && aws apigateway delete-rest-api --rest-api-id "$API_ID"'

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
STAGE_ARN="arn:aws:apigateway:${PARITY_REGION}::/restapis/${API_ID}/stages/${STAGE}"

cat >"$RULES_FILE" <<'EOF'
[
  {
    "Name": "BlockHeader",
    "Priority": 0,
    "Action": { "Block": {} },
    "VisibilityConfig": {
      "SampledRequestsEnabled": true,
      "CloudWatchMetricsEnabled": true,
      "MetricName": "BlockHeader"
    },
    "Statement": {
      "ByteMatchStatement": {
        "SearchString": "YmxvY2ttZQ==",
        "FieldToMatch": { "SingleHeader": { "Name": "x-waf-test" } },
        "TextTransformations": [{ "Priority": 0, "Type": "NONE" }],
        "PositionalConstraint": "CONTAINS"
      }
    }
  }
]
EOF

CREATE="$(aws wafv2 create-web-acl \
	--name "$ACL_NAME" \
	--scope REGIONAL \
	--default-action Allow={} \
	--visibility-config SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName=swParityWaf \
	--rules "file://${RULES_FILE}" \
	--output json)"
ACL_ARN="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["Summary"]["ARN"])' <<<"$CREATE")"
ACL_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["Summary"]["Id"])' <<<"$CREATE")"
LOCK="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["Summary"]["LockToken"])' <<<"$CREATE")"

assoc_ok=0
for _ in $(seq 1 18); do
	if aws wafv2 associate-web-acl --web-acl-arn "$ACL_ARN" --resource-arn "$STAGE_ARN" >/dev/null 2>"${TMPDIR:-/tmp}/sw-waf-assoc.err"; then
		assoc_ok=1
		break
	fi
	# WAFUnavailableEntityException while API GW stage propagates
	sleep 5
done
[[ "$assoc_ok" -eq 1 ]] || {
	cat "${TMPDIR:-/tmp}/sw-waf-assoc.err" >&2
	parity_die "associate-web-acl failed"
}
# Association / stage deploy lag on real.
[[ "$PARITY_TARGET" == "real" ]] && sleep 20 || sleep 2

if [[ "$PARITY_TARGET" == "local" ]]; then
	BASE="${PARITY_EP}/restapis/${API_ID}/${STAGE}/_user_request_"
	allow_code="$(curl -sS -o /tmp/sw-waf-allow.body -w '%{http_code}' \
		-H 'x-waf-test: allow' "${BASE}/" || true)"
	block_code="$(curl -sS -o /tmp/sw-waf-block.body -w '%{http_code}' \
		-H 'x-waf-test: please-blockme-now' "${BASE}/" || true)"
else
	BASE="https://${API_ID}.execute-api.${PARITY_REGION}.amazonaws.com/${STAGE}"
	allow_code="$(curl -sS -o /tmp/sw-waf-allow.body -w '%{http_code}' \
		-H 'x-waf-test: allow' "${BASE}/" || true)"
	block_code="$(curl -sS -o /tmp/sw-waf-block.body -w '%{http_code}' \
		-H 'x-waf-test: please-blockme-now' "${BASE}/" || true)"
fi

[[ "$allow_code" == "200" ]] || parity_die "allow path want 200 got ${allow_code}: $(cat /tmp/sw-waf-allow.body 2>/dev/null || true)"
parity_pass "allow request → 200"

[[ "$block_code" == "403" ]] || parity_die "ByteMatch block want 403 got ${block_code}: $(cat /tmp/sw-waf-block.body 2>/dev/null || true)"
parity_pass "ByteMatch User-Agent CONTAINS → 403"

# Refresh lock token for cleanup delete.
LOCK="$(aws wafv2 get-web-acl --name "$ACL_NAME" --scope REGIONAL --id "$ACL_ID" \
	--query LockToken --output text)"
