#!/usr/bin/env bash
# #442: FMS SECURITY_GROUPS_COMMON PutPolicy fans out a managed SG into a
# member account (local multi-account). Observe via describe-security-groups
# + ListComplianceStatus / GetComplianceDetail.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
SECRET="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
TS="$(date +%s)"
KEEP="${AWSBOX_FMS_ORG_KEEP:-${KEEP:-0}}"

ACCOUNT_A="111111111111"
ACCOUNT_B="222222222222"
KEY_A="awsbox-a"
KEY_B="awsbox-b"
FMS_NAME="awsbox-fms-org-${TS}"
SG_NAME="FMManaged-awsbox-fms-org-${TS}"
FMS_POLICY_ID=""

unset AWS_PROFILE AWS_SESSION_TOKEN || true
export AWS_DEFAULT_REGION="$REGION"

aws_as() {
	local key="$1" secret="$2"
	shift 2
	env -u AWS_SESSION_TOKEN AWS_ACCESS_KEY_ID="$key" AWS_SECRET_ACCESS_KEY="$secret" \
		aws --endpoint-url "$EP" --region "$REGION" "$@"
}

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	[[ -n "$FMS_POLICY_ID" ]] && aws_as "$KEY_A" "$SECRET" fms delete-policy \
		--policy-id "$FMS_POLICY_ID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "endpoint $EP"

got="$(aws_as "$KEY_A" "$SECRET" sts get-caller-identity --query Account --output text 2>/dev/null || true)"
if [[ "$got" != "$ACCOUNT_A" ]]; then
	fail "key ${KEY_A} is account '${got:-<error>}', want ${ACCOUNT_A}.
Set AWSBOX_ACCOUNT_IDS=${KEY_A}=${ACCOUNT_A},${KEY_B}=${ACCOUNT_B},awsbox-c=333333333333 on LocalEmu, then recreate it (docs/multi-account.md)."
fi
got="$(aws_as "$KEY_B" "$SECRET" sts get-caller-identity --query Account --output text)"
[[ "$got" == "$ACCOUNT_B" ]] || fail "key ${KEY_B} is account ${got}, want ${ACCOUNT_B}"
echo "OK: key→account A=${ACCOUNT_A} B=${ACCOUNT_B}"

FMS_FILE="${TMPDIR:-/tmp}/awsbox-fms-org-$$.json"
cat >"$FMS_FILE" <<EOF
{
  "PolicyName": "${FMS_NAME}",
  "RemediationEnabled": true,
  "ExcludeResourceTags": false,
  "ResourceType": "AWS::EC2::SecurityGroup",
  "IncludeMap": {
    "ACCOUNT": ["${ACCOUNT_B}"]
  },
  "SecurityServicePolicyData": {
    "Type": "SECURITY_GROUPS_COMMON",
    "ManagedServiceData": "{\"type\":\"SECURITY_GROUPS_COMMON\",\"securityGroupName\":\"${SG_NAME}\",\"securityGroupDescription\":\"fms org smoke\"}"
  }
}
EOF

FMS_PUT="$(aws_as "$KEY_A" "$SECRET" fms put-policy --policy "file://${FMS_FILE}" --output json)"
rm -f "$FMS_FILE"
FMS_POLICY_ID="$(echo "$FMS_PUT" | python3 -c 'import json,sys; print(json.load(sys.stdin)["Policy"]["PolicyId"])')"

# Member account must see the managed SG (enforceable config).
SG_JSON="$(aws_as "$KEY_B" "$SECRET" ec2 describe-security-groups --filters \
	"Name=tag:fms-policy-id,Values=${FMS_POLICY_ID}" --output json)"
echo "$SG_JSON" | SG_NAME="$SG_NAME" FMS_POLICY_ID="$FMS_POLICY_ID" ACCOUNT_B="$ACCOUNT_B" python3 -c '
import json, os, sys
groups = json.load(sys.stdin).get("SecurityGroups") or []
if not groups:
    raise SystemExit("FAIL: no managed SG in member account B")
sg = groups[0]
got_name = sg.get("GroupName")
if got_name != os.environ["SG_NAME"]:
    raise SystemExit(f"FAIL: unexpected SG name {got_name}")
got_owner = sg.get("OwnerId")
want_owner = os.environ["ACCOUNT_B"]
if got_owner != want_owner:
    raise SystemExit(f"FAIL: SG owner {got_owner} != {want_owner}")
tags = {t.get("Key"): t.get("Value") for t in (sg.get("Tags") or [])}
if tags.get("fms-policy-id") != os.environ["FMS_POLICY_ID"]:
    raise SystemExit(f"FAIL: missing fms-policy-id tag: {tags}")
print(sg.get("GroupId"))
' >"${TMPDIR:-/tmp}/awsbox-fms-sg-$$.txt"
SG_ID="$(cat "${TMPDIR:-/tmp}/awsbox-fms-sg-$$.txt")"
rm -f "${TMPDIR:-/tmp}/awsbox-fms-sg-$$.txt"
echo "OK: member B has managed SG ${SG_ID}"

STATUS="$(aws_as "$KEY_A" "$SECRET" fms list-compliance-status --policy-id "$FMS_POLICY_ID" --output json)"
echo "$STATUS" | ACCOUNT_B="$ACCOUNT_B" SG_ID="$SG_ID" python3 -c '
import json, os, sys
rows = json.load(sys.stdin).get("PolicyComplianceStatusList") or []
match = [r for r in rows if r.get("MemberAccount") == os.environ["ACCOUNT_B"]]
if not match:
    raise SystemExit(f"FAIL: no compliance row for B: {rows}")
evals = match[0].get("EvaluationResults") or []
if not evals or evals[0].get("ComplianceStatus") != "COMPLIANT":
    raise SystemExit(f"FAIL: expected COMPLIANT: {evals}")
violator = (evals[0].get("Violator") or {}).get("ResourceId")
want_sg = os.environ["SG_ID"]
if violator and violator != want_sg:
    raise SystemExit(f"FAIL: compliance resource {violator} != {want_sg}")
'
echo "OK: ListComplianceStatus COMPLIANT for B"

DETAIL="$(aws_as "$KEY_A" "$SECRET" fms get-compliance-detail \
	--policy-id "$FMS_POLICY_ID" --member-account "$ACCOUNT_B" --output json)"
echo "$DETAIL" | ACCOUNT_B="$ACCOUNT_B" python3 -c '
import json, os, sys
detail = json.load(sys.stdin).get("PolicyComplianceDetail") or {}
if detail.get("MemberAccount") != os.environ["ACCOUNT_B"]:
    raise SystemExit(f"FAIL: GetComplianceDetail member {detail}")
# Compliant accounts have an empty Violators list (botocore shape).
if detail.get("Violators"):
    raise SystemExit(f"FAIL: expected no violators: {detail}")
'
echo "OK: GetComplianceDetail no violators for B (SG ${SG_ID})"

# DeletePolicy tears down the managed SG in B.
aws_as "$KEY_A" "$SECRET" fms delete-policy --policy-id "$FMS_POLICY_ID" >/dev/null
FMS_POLICY_ID=""
LEFT="$(aws_as "$KEY_B" "$SECRET" ec2 describe-security-groups --filters \
	"Name=group-name,Values=${SG_NAME}" --output json)"
echo "$LEFT" | python3 -c '
import json, sys
groups = json.load(sys.stdin).get("SecurityGroups") or []
if groups:
    raise SystemExit(f"FAIL: managed SG still present after DeletePolicy: {groups}")
'
echo "OK: DeletePolicy removed managed SG from B"
echo "OK: fms org enforcement (${FMS_NAME})"
