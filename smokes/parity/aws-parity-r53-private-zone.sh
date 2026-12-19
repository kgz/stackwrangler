#!/usr/bin/env bash
# Dual-target parity: Route 53 private hosted zone ↔ VPC association (#980, from #302 / #206).
#
# Usage:
#   ./smokes/parity/aws-parity-r53-private-zone.sh                         # local (LocalEmu :4566)
#   ./bin/parity run --id r53-private-zone --target real --approve-cost    # real AWS (needs approval)
#
# Asserts (both targets):
#   happy: PrivateZone=true with VPC A; ListHostedZonesByVPC A lists it, B does not;
#          record UPSERT round-trips; associate B → listed; disassociate B → gone
#   sad:   disassociating the last VPC → LastVPCAssociation;
#          DeleteHostedZone with a non-NS/SOA record → HostedZoneNotEmpty
#   teardown: records + zone deleted in-run; both VPCs deleted; leftover check by name/tag
# In-VPC DNS answers (resolver dataplane) stay local-only: smokes/networking/r53-private-smoke.sh.
#
# Real AWS footprint (region AWSBOX_PARITY_REGION, default ap-southeast-2):
#   2 empty VPCs (DNS support + hostnames on; no subnets, IGW, NAT, EIP), 1 private hosted zone,
#   ≤2 record sets. No compute, no KMS.
# Cost (real, ~1–2 min): $0 — a hosted zone deleted within 12 h of creation is not
#   charged; VPCs are free; no DNS queries are made.
# Worst case if zone delete fails: $0.50 for the month (hosted-zone charge is monthly, not
#   prorated) per leftover zone, until deleted. The leftover check fails loudly with the zone id.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHECK_ID="r53-private-zone"
if [[ -z "${PARITY_TARGET:-}" ]]; then
	[[ $# -gt 0 ]] || set -- --target local
	exec "$ROOT/bin/parity" run --id "$CHECK_ID" "$@"
fi
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
parity_run_id

ZONE_NAME="${PARITY_RUN_ID}.sw-parity.internal"
TAGS="[{Key=sw-parity-run,Value=${PARITY_RUN_ID}},{Key=sw-parity-check,Value=${CHECK_ID}}]"
REC_NAME="app.${ZONE_NAME}."
REC_IP="10.232.1.10"
VPC_A="" VPC_B="" ZONE_ID=""

zid() { echo "${1##*/}"; }

zones_for_vpc() {
	aws route53 list-hosted-zones-by-vpc --vpc-id "$1" --vpc-region "$PARITY_REGION" \
		--query 'HostedZoneSummaries[].HostedZoneId' --output text | tr '\t' '\n' | sed 's#.*/##'
}

record_change() {
	local action="$1"
	python3 - "$action" "$REC_NAME" "$REC_IP" <<'PY'
import json, sys
action, name, ip = sys.argv[1:]
print(json.dumps({"Changes": [{"Action": action, "ResourceRecordSet": {
    "Name": name, "Type": "A", "TTL": 30, "ResourceRecords": [{"Value": ip}]}}]}))
PY
}

teardown() {
	if [[ -n "$ZONE_ID" ]]; then
		aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "$(record_change DELETE)"
		aws route53 disassociate-vpc-from-hosted-zone --hosted-zone-id "$ZONE_ID" \
			--vpc "VPCRegion=${PARITY_REGION},VPCId=${VPC_B}"
		parity_retry 6 5 aws route53 delete-hosted-zone --id "$ZONE_ID"
	fi
	[[ -n "$VPC_B" ]] && parity_retry 12 5 aws ec2 delete-vpc --vpc-id "$VPC_B"
	[[ -n "$VPC_A" ]] && parity_retry 12 5 aws ec2 delete-vpc --vpc-id "$VPC_A"
	return 0
}

leftovers() {
	local bad=0 out
	out="$(aws route53 list-hosted-zones-by-name --dns-name "$ZONE_NAME" --max-items 5 \
		--query "HostedZones[?Name=='${ZONE_NAME}.'].Id" --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER hosted zone ${ZONE_NAME}: ${out} (\$0.50/mo)" >&2; bad=1; }
	out="$(aws ec2 describe-vpcs --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		--query 'Vpcs[].VpcId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER VPC: ${out}" >&2; bad=1; }
	return "$bad"
}

on_cleanup teardown
PARITY_LEFTOVER_CHECK=leftovers

mk_vpc() {
	local cidr="$1" id
	id="$(aws ec2 create-vpc --cidr-block "$cidr" \
		--tag-specifications "ResourceType=vpc,Tags=${TAGS}" --query Vpc.VpcId --output text)"
	aws ec2 modify-vpc-attribute --vpc-id "$id" --enable-dns-support >/dev/null
	aws ec2 modify-vpc-attribute --vpc-id "$id" --enable-dns-hostnames >/dev/null
	echo "$id"
}

echo "==> run=${PARITY_RUN_ID} zone=${ZONE_NAME}"
VPC_A="$(mk_vpc 10.232.0.0/16)"
VPC_B="$(mk_vpc 10.233.0.0/16)"

ZONE_ID="$(zid "$(aws route53 create-hosted-zone --name "$ZONE_NAME" --caller-reference "$PARITY_RUN_ID" \
	--hosted-zone-config "PrivateZone=true,Comment=${PARITY_RUN_ID}" \
	--vpc "VPCRegion=${PARITY_REGION},VPCId=${VPC_A}" \
	--query HostedZone.Id --output text)")"
[[ -n "$ZONE_ID" && "$ZONE_ID" != "None" ]] || parity_die "CreateHostedZone returned no id"
echo "zone ${ZONE_ID}"

PRIV="$(aws route53 get-hosted-zone --id "$ZONE_ID" --query HostedZone.Config.PrivateZone --output text)"
[[ "$PRIV" == "True" || "$PRIV" == "true" ]] || parity_die "PrivateZone=${PRIV}"
ASSOC="$(aws route53 get-hosted-zone --id "$ZONE_ID" --query 'VPCs[].VPCId' --output text)"
[[ "$ASSOC" == *"$VPC_A"* ]] || parity_die "GetHostedZone VPCs=${ASSOC} missing ${VPC_A}"
parity_pass "private zone created with ${VPC_A}"

zones_for_vpc "$VPC_A" | grep -qx "$ZONE_ID" || parity_die "ListHostedZonesByVPC(A) missing ${ZONE_ID}"
if zones_for_vpc "$VPC_B" | grep -qx "$ZONE_ID"; then
	parity_die "ListHostedZonesByVPC(B) lists ${ZONE_ID} before association"
fi
parity_pass "ListHostedZonesByVPC: A lists zone, B does not"

aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "$(record_change UPSERT)" >/dev/null
GOT="$(aws route53 list-resource-record-sets --hosted-zone-id "$ZONE_ID" \
	--query "ResourceRecordSets[?Name=='${REC_NAME}' && Type=='A'].ResourceRecords[0].Value" --output text)"
[[ "$GOT" == "$REC_IP" ]] || parity_die "record ${REC_NAME} = '${GOT}', want ${REC_IP}"
parity_pass "A record round-trips"

echo "==> sad: delete non-empty zone"
set +e
OUT="$(aws route53 delete-hosted-zone --id "$ZONE_ID" 2>&1)"
RC=$?
set -e
[[ "$RC" -ne 0 ]] || parity_die "DeleteHostedZone succeeded with a live A record"
[[ "$OUT" == *HostedZoneNotEmpty* ]] || parity_die "want HostedZoneNotEmpty, got: ${OUT}"
parity_pass "DeleteHostedZone non-empty → HostedZoneNotEmpty"

echo "==> associate / disassociate VPC B"
aws route53 associate-vpc-with-hosted-zone --hosted-zone-id "$ZONE_ID" \
	--vpc "VPCRegion=${PARITY_REGION},VPCId=${VPC_B}" >/dev/null
zones_for_vpc "$VPC_B" | grep -qx "$ZONE_ID" || parity_die "ListHostedZonesByVPC(B) missing zone after associate"
parity_pass "associate VPC B → listed"
aws route53 disassociate-vpc-from-hosted-zone --hosted-zone-id "$ZONE_ID" \
	--vpc "VPCRegion=${PARITY_REGION},VPCId=${VPC_B}" >/dev/null
if zones_for_vpc "$VPC_B" | grep -qx "$ZONE_ID"; then
	parity_die "ListHostedZonesByVPC(B) still lists zone after disassociate"
fi
parity_pass "disassociate VPC B → gone"

echo "==> sad: disassociate last VPC"
set +e
OUT="$(aws route53 disassociate-vpc-from-hosted-zone --hosted-zone-id "$ZONE_ID" \
	--vpc "VPCRegion=${PARITY_REGION},VPCId=${VPC_A}" 2>&1)"
RC=$?
set -e
[[ "$RC" -ne 0 ]] || parity_die "disassociating the last VPC succeeded"
[[ "$OUT" == *LastVPCAssociation* ]] || parity_die "want LastVPCAssociation, got: ${OUT}"
parity_pass "last VPC disassociate → LastVPCAssociation"

parity_finish
