#!/usr/bin/env bash
# #441: Network Firewall local EvaluatePacket — aws:pass / aws:drop (+ Suricata).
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
DROP_RG="awsbox-nfw-drop-${TS}"
PASS_RG="awsbox-nfw-suri-${TS}"
POLICY_NAME="awsbox-nfw-pkt-${TS}"
KEEP="${AWSBOX_NFW_KEEP:-${KEEP:-0}}"
DROP_ARN=""
SURI_ARN=""
FW_POLICY_ARN=""

aws() { command aws --endpoint-url "$EP" --region "$REGION" "$@"; }

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	[[ -n "$FW_POLICY_ARN" ]] && aws network-firewall delete-firewall-policy \
		--firewall-policy-arn "$FW_POLICY_ARN" >/dev/null 2>&1 || true
	[[ -n "$DROP_ARN" ]] && aws network-firewall delete-rule-group \
		--rule-group-arn "$DROP_ARN" --type STATELESS >/dev/null 2>&1 || true
	[[ -n "$SURI_ARN" ]] && aws network-firewall delete-rule-group \
		--rule-group-arn "$SURI_ARN" --type STATEFUL >/dev/null 2>&1 || true
}
trap cleanup EXIT

eval_packet() {
	# Local-only op — not in AWS CLI models. Signed JSON to LocalEmu.
	EP="$EP" REGION="$REGION" AK="$AWS_ACCESS_KEY_ID" SK="$AWS_SECRET_ACCESS_KEY" \
		PAYLOAD="$1" python3 - <<'PY'
import json, os, sys, urllib.error, urllib.request
from botocore.auth import SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.credentials import Credentials

ep = os.environ["EP"].rstrip("/")
payload = os.environ["PAYLOAD"]
headers = {
    "Content-Type": "application/x-amz-json-1.0",
    "X-Amz-Target": "NetworkFirewall_20201112.EvaluatePacket",
}
req = AWSRequest(method="POST", url=ep + "/", data=payload, headers=headers)
SigV4Auth(
    Credentials(os.environ["AK"], os.environ["SK"]),
    "network-firewall",
    os.environ["REGION"],
).add_auth(req)
prepared = req.prepare()
body = prepared.body
if isinstance(body, str):
    body = body.encode("utf-8")
try:
    with urllib.request.urlopen(
        urllib.request.Request(
            prepared.url,
            data=body,
            headers=dict(prepared.headers),
            method="POST",
        ),
        timeout=30,
    ) as resp:
        body = resp.read().decode()
except urllib.error.HTTPError as exc:
    err = exc.read().decode()
    print(err, file=sys.stderr)
    raise SystemExit(f"EvaluatePacket HTTP {exc.code}") from exc
print(body)
PY
}

DROP_FILE="${TMPDIR:-/tmp}/awsbox-nfw-drop-$$.json"
cat >"$DROP_FILE" <<'EOF'
{
  "RulesSource": {
    "StatelessRulesAndCustomActions": {
      "StatelessRules": [
        {
          "Priority": 1,
          "RuleDefinition": {
            "Actions": ["aws:drop"],
            "MatchAttributes": {
              "Sources": [{"AddressDefinition": "0.0.0.0/0"}],
              "Destinations": [{"AddressDefinition": "10.0.0.99/32"}],
              "Protocols": [6]
            }
          }
        }
      ]
    }
  }
}
EOF

DROP_CREATE="$(aws network-firewall create-rule-group \
	--rule-group-name "$DROP_RG" \
	--type STATELESS \
	--capacity 10 \
	--rule-group "file://${DROP_FILE}" \
	--description "awsbox nfw packet drop" \
	--output json)"
rm -f "$DROP_FILE"
DROP_ARN="$(echo "$DROP_CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["RuleGroupResponse"]["RuleGroupArn"])')"

SURI_FILE="${TMPDIR:-/tmp}/awsbox-nfw-suri-$$.json"
cat >"$SURI_FILE" <<'EOF'
{
  "RulesSource": {
    "RulesString": "drop tcp any any -> 10.0.0.50 80 (msg:\"nfw smoke drop\"; sid:1001;)\n"
  }
}
EOF

SURI_CREATE="$(aws network-firewall create-rule-group \
	--rule-group-name "$PASS_RG" \
	--type STATEFUL \
	--capacity 10 \
	--rule-group "file://${SURI_FILE}" \
	--description "awsbox nfw suricata drop" \
	--output json)"
rm -f "$SURI_FILE"
SURI_ARN="$(echo "$SURI_CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["RuleGroupResponse"]["RuleGroupArn"])')"

POLICY_FILE="${TMPDIR:-/tmp}/awsbox-nfw-pkt-pol-$$.json"
cat >"$POLICY_FILE" <<EOF
{
  "StatelessDefaultActions": ["aws:pass"],
  "StatelessFragmentDefaultActions": ["aws:pass"],
  "StatelessRuleGroupReferences": [
    {"ResourceArn": "${DROP_ARN}", "Priority": 10}
  ],
  "StatefulRuleGroupReferences": [
    {"ResourceArn": "${SURI_ARN}"}
  ]
}
EOF

POL_CREATE="$(aws network-firewall create-firewall-policy \
	--firewall-policy-name "$POLICY_NAME" \
	--firewall-policy "file://${POLICY_FILE}" \
	--description "awsbox nfw packet policy" \
	--output json)"
rm -f "$POLICY_FILE"
FW_POLICY_ARN="$(echo "$POL_CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["FirewallPolicyResponse"]["FirewallPolicyArn"])')"

packet_json() {
	FW_POLICY_ARN="$FW_POLICY_ARN" SRC="$1" DST="$2" SPORT="$3" DPORT="$4" PROTO="$5" python3 - <<'PY'
import json, os
print(json.dumps({
  "FirewallPolicyArn": os.environ["FW_POLICY_ARN"],
  "SourceIp": os.environ["SRC"],
  "DestinationIp": os.environ["DST"],
  "SourcePort": os.environ["SPORT"],
  "DestinationPort": os.environ["DPORT"],
  "Protocol": int(os.environ["PROTO"]),
}))
PY
}

DROP_OUT="$(eval_packet "$(packet_json 10.0.0.1 10.0.0.99 12345 443 6)")"
echo "$DROP_OUT" | python3 -c '
import json, sys
doc = json.load(sys.stdin)
assert doc.get("Action") == "aws:drop", doc
print("OK: stateless aws:drop for 10.0.0.99")
'

PASS_OUT="$(eval_packet "$(packet_json 10.0.0.1 10.0.0.10 12345 443 6)")"
echo "$PASS_OUT" | python3 -c '
import json, sys
doc = json.load(sys.stdin)
assert doc.get("Action") == "aws:pass", doc
print("OK: default aws:pass for unmatched dest")
'

SURI_OUT="$(eval_packet "$(packet_json 10.0.0.1 10.0.0.50 50000 80 6)")"
echo "$SURI_OUT" | python3 -c '
import json, sys
doc = json.load(sys.stdin)
assert doc.get("Action") == "aws:drop", doc
print("OK: Suricata drop tcp -> 10.0.0.50:80")
'

echo "OK: network-firewall EvaluatePacket allow/deny (${POLICY_NAME})"
