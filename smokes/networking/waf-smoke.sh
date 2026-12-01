#!/usr/bin/env bash
# WAFv2 control plane via CFN: AWS::WAFv2::WebACL + WebACLAssociation + SSM ARN (#325).
# Rule evaluation is NOT real edge WAF — API store/associate only (docs/waf.md).
# Slice: examples/serverless-v3-rest/slices/waf/

# WAFv2 control plane: WebACL (rate + managed-style rule) + associate to API GW stage.
# Narrow ByteMatch edge eval is covered by waf-rule-eval-smoke.sh (docs/waf.md).
# Slice shape: examples/serverless-v3-rest/slices/waf/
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
API_NAME="awsbox-waf-api-${TS}"
STAGE="prod"
SSM_PARAM="/demo/waf/${TS}/web-acl-arn"
STACK="awsbox-waf-${TS}"
SLICE="$ROOT/examples/serverless-v3-rest/slices/waf"
KEEP="${AWSBOX_WAF_KEEP:-0}"
API_ID=""
ACL_ARN=""

aws() { command aws --endpoint-url "$EP" --region "$REGION" "$@"; }

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	aws cloudformation delete-stack --stack-name "$STACK" >/dev/null 2>&1 || true
	# Wait briefly so delete can finish before API cleanup
	for _ in $(seq 1 30); do
		st="$(aws cloudformation describe-stacks --stack-name "$STACK" \
			--query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo DELETE_COMPLETE)"
		[[ "$st" == "DELETE_COMPLETE" || "$st" == "DELETE_COMPLETE"* ]] && break
		[[ "$st" == "None" || "$st" == "" ]] && break
		# describe fails once stack is gone
		aws cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1 || break
		sleep 1
	done
	[[ -n "$API_ID" ]] && aws apigateway delete-rest-api --rest-api-id "$API_ID" >/dev/null 2>&1 || true
	aws ssm delete-parameter --name "$SSM_PARAM" >/dev/null 2>&1 || true
}
trap cleanup EXIT

[[ -f "$SLICE/template.yaml" ]] || { echo "FAIL: missing slice $SLICE/template.yaml" >&2; exit 1; }

# Classic WAF stub (ListWebACLs empty list — not Create).
CLASSIC="$(aws waf list-web-acls --output json)"
echo "$CLASSIC" | python3 -c 'import json,sys; json.load(sys.stdin)' >/dev/null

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

# Create via CFN (WebACL + Association + SSM)
aws cloudformation deploy \
	--stack-name "$STACK" \
	--template-file "$SLICE/template.yaml" \
	--parameter-overrides \
	"RestApiId=${API_ID}" \
	"StageName=${STAGE}" \
	"WebAclArnParamName=${SSM_PARAM}" \
	--no-fail-on-empty-changeset

STATUS="$(aws cloudformation describe-stacks --stack-name "$STACK" \
	--query 'Stacks[0].StackStatus' --output text)"
[[ "$STATUS" == CREATE_COMPLETE || "$STATUS" == UPDATE_COMPLETE ]] || {
	echo "FAIL: stack status $STATUS" >&2
	aws cloudformation describe-stack-events --stack-name "$STACK" \
		--query 'StackEvents[?ResourceStatus==`CREATE_FAILED`].[LogicalResourceId,ResourceStatusReason]' \
		--output text >&2 || true
	exit 1
}

ACL_ARN="$(aws cloudformation describe-stacks --stack-name "$STACK" \
	--query "Stacks[0].Outputs[?OutputKey=='WebAclArn'].OutputValue" --output text)"
[[ -n "$ACL_ARN" && "$ACL_ARN" != "None" ]] || { echo "FAIL: missing WebAclArn output" >&2; exit 1; }

SSM_VAL="$(aws ssm get-parameter --name "$SSM_PARAM" --query 'Parameter.Value' --output text)"
[[ "$SSM_VAL" == "$ACL_ARN" ]] || { echo "FAIL: SSM ACL ARN mismatch" >&2; exit 1; }

FOR_RES="$(aws wafv2 get-web-acl-for-resource --resource-arn "$STAGE_ARN" --output json)"
GOT_ARN="$(echo "$FOR_RES" | python3 -c 'import json,sys; print(json.load(sys.stdin)["WebACL"]["ARN"])')"
[[ "$GOT_ARN" == "$ACL_ARN" ]] || { echo "FAIL: get-web-acl-for-resource $GOT_ARN != $ACL_ARN" >&2; exit 1; }

LISTED="$(aws wafv2 list-resources-for-web-acl --web-acl-arn "$ACL_ARN" --output json)"
echo "$LISTED" | STAGE_ARN="$STAGE_ARN" python3 -c '
import json, os, sys
arns = json.load(sys.stdin).get("ResourceArns") or []
want = os.environ["STAGE_ARN"]
if want not in arns:
    raise SystemExit(f"FAIL: stage not in list-resources-for-web-acl: {arns}")
'

# Update: bump Description on WebACL via change-set-less deploy
TMP_TMPL="${TMPDIR:-/tmp}/awsbox-waf-cfn-update-$$.yaml"
python3 - "$SLICE/template.yaml" "$TMP_TMPL" <<'PY'
import pathlib, sys
src, dst = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
text = src.read_text()
if "Description: awsbox waf slice" not in text:
    raise SystemExit("FAIL: expected Description in slice template")
dst.write_text(text.replace(
    "Description: awsbox waf slice",
    "Description: awsbox waf slice updated",
    1,
))
PY
aws cloudformation deploy \
	--stack-name "$STACK" \
	--template-file "$TMP_TMPL" \
	--parameter-overrides \
	"RestApiId=${API_ID}" \
	"StageName=${STAGE}" \
	"WebAclArnParamName=${SSM_PARAM}" \
	--no-fail-on-empty-changeset
rm -f "$TMP_TMPL"

UPD_STATUS="$(aws cloudformation describe-stacks --stack-name "$STACK" \
	--query 'Stacks[0].StackStatus' --output text)"
[[ "$UPD_STATUS" == UPDATE_COMPLETE || "$UPD_STATUS" == CREATE_COMPLETE ]] || {
	echo "FAIL: update stack status $UPD_STATUS" >&2
	exit 1
}

# ACL id/name from ARN: …/webacl/NAME/ID
ACL_NAME="$(python3 -c 'import sys; a=sys.argv[1].split("/"); print(a[-2])' "$ACL_ARN")"
ACL_ID="$(python3 -c 'import sys; a=sys.argv[1].split("/"); print(a[-1])' "$ACL_ARN")"
DESC="$(aws wafv2 get-web-acl --name "$ACL_NAME" --scope REGIONAL --id "$ACL_ID" \
	--query 'WebACL.Description' --output text)"
[[ "$DESC" == *"updated"* ]] || { echo "FAIL: description not updated ($DESC)" >&2; exit 1; }

# Delete stack (Association + WebACL + SSM)
aws cloudformation delete-stack --stack-name "$STACK"
for _ in $(seq 1 60); do
	if ! aws cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1; then
		break
	fi
	st="$(aws cloudformation describe-stacks --stack-name "$STACK" \
		--query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo DELETE_COMPLETE)"
	[[ "$st" == DELETE_COMPLETE ]] && break
	[[ "$st" == DELETE_FAILED ]] && {
		echo "FAIL: stack DELETE_FAILED" >&2
		aws cloudformation describe-stack-events --stack-name "$STACK" \
			--query 'StackEvents[?ResourceStatus==`DELETE_FAILED`].[LogicalResourceId,ResourceStatusReason]' \
			--output text >&2 || true
		exit 1
	}
	sleep 1
done

# Association cleared
if aws wafv2 get-web-acl-for-resource --resource-arn "$STAGE_ARN" >/dev/null 2>&1; then
	# moto may error or return empty — only fail if ACL ARN still matches
	STILL="$(aws wafv2 get-web-acl-for-resource --resource-arn "$STAGE_ARN" --output json 2>/dev/null || echo '{}')"
	echo "$STILL" | ACL_ARN="$ACL_ARN" python3 -c '
import json, os, sys
d = json.load(sys.stdin)
w = d.get("WebACL") or {}
arn = w.get("ARN") or w.get("Arn")
if arn and arn == os.environ["ACL_ARN"]:
    raise SystemExit("FAIL: association still present after stack delete")
'
fi

echo "OK: CFN AWS::WAFv2::WebACL + WebACLAssociation (${STACK})"
echo "NOTE: rule evaluation is not real edge WAF — control-plane / association only"

echo "OK: wafv2 WebACL + associate (${ACL_NAME})"
echo "NOTE: rate/managed rules not evaluated here — see waf-rule-eval-smoke.sh for ByteMatch 403"
echo "OK: waf classic ListWebACLs stub"
echo "OK: SSM ${SSM_PARAM} → ACL ARN (slice shape)"
