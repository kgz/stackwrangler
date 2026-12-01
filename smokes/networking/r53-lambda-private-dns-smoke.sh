#!/usr/bin/env bash
# Lambda VpcConfig private DNS: associated VPC resolves; unassociated VPC does not.
# Companion to r53-private-smoke.sh (ECS/EC2). Requires resolver + Lambda --dns hooks
# (./bin/stackwrangler up --force). docs/r53-private.md · #245
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

HOST_PORT="${AWSBOX_R53_LAMBDA_HOST_PORT:-${AWSBOX_R53_HOST_PORT:-24566}}"
EP="${AWSBOX_R53_LAMBDA_ENDPOINT:-${AWSBOX_R53_ENDPOINT:-http://127.0.0.1:${HOST_PORT}}}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
KEY="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
SECRET="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
TS="$(date +%s)"
KEEP="${AWSBOX_R53_LAMBDA_KEEP:-0}"
RECREATE="${AWSBOX_R53_LAMBDA_RECREATE:-${AWSBOX_R53_RECREATE:-1}}"
ZONE_NAME="awsbox-lambda-${TS}.internal"
FN_OK="awsbox-r53-ok-${TS}"
FN_NO="awsbox-r53-no-${TS}"
ROLE_NAME="awsbox-lambda-basic"
ROLE_ARN="arn:aws:iam::000000000000:role/${ROLE_NAME}"
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
ZIP="$ROOT/.awsbox/r53-lambda-dns-${TS}.zip"
RECORD_NAME="probe.${ZONE_NAME}"
RECORD_IP="203.0.113.245"

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="$REGION"
export AWSBOX_LOCALEMU_HOST_PORT="$HOST_PORT"
export AWSBOX_SECRET_KEY="$SECRET"
export AWSBOX_ACCESS_KEY="$KEY"

VPC_A="" VPC_B="" SUB_A="" SUB_B="" SG_A="" SG_B="" ZONE_ID=""

aws() {
	command aws --endpoint-url "$EP" --region "$REGION" "$@"
}

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

cleanup() {
	local rc=$?
	set +e
	rm -f "$ZIP" \
		"$ROOT/.awsbox/r53-lambda-ok-${TS}.out" \
		"$ROOT/.awsbox/r53-lambda-no-${TS}.out"
	if [[ "$KEEP" == "1" ]]; then
		echo "KEEP=1; leaving resources (exit $rc)"
		exit "$rc"
	fi
	aws lambda delete-function --function-name "$FN_OK" >/dev/null 2>&1 || true
	aws lambda delete-function --function-name "$FN_NO" >/dev/null 2>&1 || true
	if [[ -n "$ZONE_ID" ]]; then
		python3 - "$ZONE_ID" "$EP" "$REGION" <<'PY' || true
import json, subprocess, sys
zone, ep, region = sys.argv[1:]
out = subprocess.check_output([
    "aws", "--endpoint-url", ep, "--region", region,
    "route53", "list-resource-record-sets", "--hosted-zone-id", zone, "--output", "json",
], text=True)
changes = []
for rr in json.loads(out).get("ResourceRecordSets") or []:
    if rr.get("Type") in {"NS", "SOA"}:
        continue
    changes.append({"Action": "DELETE", "ResourceRecordSet": rr})
if changes:
    subprocess.call([
        "aws", "--endpoint-url", ep, "--region", region, "route53",
        "change-resource-record-sets", "--hosted-zone-id", zone,
        "--change-batch", json.dumps({"Changes": changes}),
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
PY
		aws route53 delete-hosted-zone --id "$ZONE_ID" >/dev/null 2>&1 || true
	fi
	[[ -n "$SG_A" ]] && aws ec2 delete-security-group --group-id "$SG_A" >/dev/null 2>&1 || true
	[[ -n "$SG_B" ]] && aws ec2 delete-security-group --group-id "$SG_B" >/dev/null 2>&1 || true
	[[ -n "$SUB_A" ]] && aws ec2 delete-subnet --subnet-id "$SUB_A" >/dev/null 2>&1 || true
	[[ -n "$SUB_B" ]] && aws ec2 delete-subnet --subnet-id "$SUB_B" >/dev/null 2>&1 || true
	[[ -n "$VPC_A" ]] && aws ec2 delete-vpc --vpc-id "$VPC_A" >/dev/null 2>&1 || true
	[[ -n "$VPC_B" ]] && aws ec2 delete-vpc --vpc-id "$VPC_B" >/dev/null 2>&1 || true
	exit "$rc"
}
trap cleanup EXIT

echo "endpoint ${EP}"
if [[ "$RECREATE" == "1" ]]; then
	docker compose -f "$ROOT/docker-compose.yml" up -d --force-recreate --no-deps localstack
else
	docker compose -f "$ROOT/docker-compose.yml" up -d --no-deps localstack
fi
for _ in $(seq 1 90); do
	code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "${EP}/" || true)"
	[[ "$code" =~ ^[12345][0-9][0-9]$ ]] && break
	sleep 2
done
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "${EP}/" || true)"
[[ "$code" =~ ^[12345][0-9][0-9]$ ]] || fail "LocalEmu not ready at ${EP} (${code})"

LS="$(docker compose -f "$ROOT/docker-compose.yml" ps -q localstack)"
[[ -n "$LS" ]] || fail "localstack container missing"
for _ in $(seq 1 40); do
	docker exec "$LS" sh -c 'grep -q "private DNS resolver starting\|vpce resolver\|DNS" /tmp/r53-resolver.log /tmp/vpce-resolver.log 2>/dev/null' \
		&& break
	sleep 1
done

mkdir -p "$ROOT/.awsbox"
python3 - "$ZIP" <<'PY'
import sys, zipfile
code = b"""const dns = require('dns').promises;
exports.handler = async (e) => {
  const name = e.name;
  try {
    const addrs = await dns.lookup(name, { all: true, family: 4 });
    return { ok: true, addrs: addrs.map((a) => a.address).sort() };
  } catch (err) {
    return { ok: false, code: err.code || String(err.message) };
  }
};
"""
with zipfile.ZipFile(sys.argv[1], "w", compression=zipfile.ZIP_DEFLATED) as z:
    z.writestr("index.js", code)
PY

aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1 \
	|| aws iam create-role --role-name "$ROLE_NAME" --assume-role-policy-document "$TRUST" >/dev/null

VPC_A="$(aws ec2 create-vpc --cidr-block 10.245.0.0/16 --query 'Vpc.VpcId' --output text)"
VPC_B="$(aws ec2 create-vpc --cidr-block 10.246.0.0/16 --query 'Vpc.VpcId' --output text)"
SUB_A="$(aws ec2 create-subnet --vpc-id "$VPC_A" --cidr-block 10.245.1.0/24 --query 'Subnet.SubnetId' --output text)"
SUB_B="$(aws ec2 create-subnet --vpc-id "$VPC_B" --cidr-block 10.246.1.0/24 --query 'Subnet.SubnetId' --output text)"
SG_A="$(aws ec2 create-security-group --group-name "r53la-${TS}" --description r53-lambda --vpc-id "$VPC_A" --query 'GroupId' --output text)"
SG_B="$(aws ec2 create-security-group --group-name "r53lb-${TS}" --description r53-lambda --vpc-id "$VPC_B" --query 'GroupId' --output text)"

ZONE_ID="$(aws route53 create-hosted-zone \
	--name "$ZONE_NAME" \
	--caller-reference "r53-lambda-${TS}" \
	--hosted-zone-config "PrivateZone=true,Comment=awsbox-lambda-dns" \
	--vpc "VPCRegion=${REGION},VPCId=${VPC_A}" \
	--query 'HostedZone.Id' --output text)"
echo "zone ${ZONE_ID}"

CHANGE="$ROOT/.awsbox/r53-lambda-change-${TS}.json"
python3 - "$RECORD_NAME" "$RECORD_IP" >"$CHANGE" <<'PY'
import json, sys
name, ip = sys.argv[1:]
print(json.dumps({"Changes": [{
    "Action": "UPSERT",
    "ResourceRecordSet": {
        "Name": name if name.endswith(".") else name + ".",
        "Type": "A",
        "TTL": 30,
        "ResourceRecords": [{"Value": ip}],
    },
}]}))
PY
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "file://${CHANGE}" >/dev/null

# Console AC: ListHostedZones must include the private zone.
LISTED="$(aws route53 list-hosted-zones --output json)"
python3 - "$LISTED" "$ZONE_NAME" <<'PY'
import json, sys
data = json.loads(sys.argv[1])
want = sys.argv[2].rstrip(".").lower()
zones = data.get("HostedZones") or []
found = None
for z in zones:
    name = str(z.get("Name") or "").rstrip(".").lower()
    if name == want:
        found = z
        break
if not found:
    raise SystemExit(f"private zone {want} missing from list-hosted-zones")
priv = bool((found.get("Config") or {}).get("PrivateZone"))
if not priv:
    raise SystemExit(f"zone {want} is not PrivateZone")
print(f"ok  console list would show private zone {found.get('Name')} id={found.get('Id')}")
PY

aws lambda create-function --function-name "$FN_OK" --runtime nodejs20.x --role "$ROLE_ARN" \
	--handler index.handler --zip-file "fileb://${ZIP}" --timeout 15 \
	--vpc-config "SubnetIds=${SUB_A},SecurityGroupIds=${SG_A}" >/dev/null

aws lambda create-function --function-name "$FN_NO" --runtime nodejs20.x --role "$ROLE_ARN" \
	--handler index.handler --zip-file "fileb://${ZIP}" --timeout 15 \
	--vpc-config "SubnetIds=${SUB_B},SecurityGroupIds=${SG_B}" >/dev/null

for name in "$FN_OK" "$FN_NO"; do
	for _ in $(seq 1 60); do
		[[ "$(aws lambda get-function --function-name "$name" --query Configuration.State --output text)" == "Active" ]] && break
		sleep 2
	done
done

OUT_OK="$ROOT/.awsbox/r53-lambda-ok-${TS}.out"
OUT_NO="$ROOT/.awsbox/r53-lambda-no-${TS}.out"
PAYLOAD="$(python3 -c 'import json,sys; print(json.dumps({"name": sys.argv[1]}))' "$RECORD_NAME")"

ok_out=""
for _ in $(seq 1 20); do
	aws lambda invoke --function-name "$FN_OK" --cli-binary-format raw-in-base64-out \
		--payload "$PAYLOAD" "$OUT_OK" >/dev/null
	if python3 - "$OUT_OK" "$RECORD_IP" <<'PY'
import json, sys
out = json.load(open(sys.argv[1]))
want = sys.argv[2]
if not out.get("ok"):
    raise SystemExit(out.get("code") or out)
addrs = out.get("addrs") or []
if want not in addrs:
    raise SystemExit(f"addrs {addrs} missing {want}")
print("ok", ",".join(addrs))
PY
	then
		ok_out="$(cat "$OUT_OK")"
		break
	fi
	echo "retry associated Lambda DNS…"
	sleep 2
done
[[ -n "$ok_out" ]] || fail "associated VPC Lambda did not resolve ${RECORD_NAME}"

aws lambda invoke --function-name "$FN_NO" --cli-binary-format raw-in-base64-out \
	--payload "$PAYLOAD" "$OUT_NO" >/dev/null
python3 - "$OUT_NO" <<'PY'
import json, sys
out = json.load(open(sys.argv[1]))
if out.get("ok"):
    raise SystemExit(f"unassociated VPC resolved: {out}")
code = str(out.get("code") or "")
# Node dns.lookup uses ENOTFOUND; getaddrinfo sometimes EAI_AGAIN
if code not in {"ENOTFOUND", "EAI_AGAIN", "ESERVFAIL"} and "ENOTFOUND" not in code:
    # accept any failure that is not a successful resolve
    if out.get("ok") is False:
        print(f"ok  unassociated miss code={code}")
        raise SystemExit(0)
    raise SystemExit(f"unexpected unassociated result: {out}")
print(f"ok  unassociated miss code={code}")
PY

echo "OK: Lambda private DNS associated=${VPC_A} denied=${VPC_B} (${RECORD_NAME})"
