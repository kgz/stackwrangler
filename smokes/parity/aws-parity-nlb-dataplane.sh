#!/usr/bin/env bash
# Dual-target parity: NLB dataplane — TCP listener → instance target (#980, from #302 / #203).
#
# Usage:
#   ./smokes/parity/aws-parity-nlb-dataplane.sh                      # local (LocalEmu :4566)
#   ./bin/parity run --id nlb-dataplane --target real --approve-cost # real AWS (needs approval)
#
# Asserts (both targets):
#   happy: instance target behind a TCP listener goes healthy; GET via NLB returns the run marker
#   sad:   after deregister-targets (delay 0) the listener stops serving the marker
#   teardown: NLB/TG/instance/SG/IGW/RT/subnet/VPC gone; no EIP allocated (baseline unchanged)
#
# Real AWS footprint (region AWSBOX_PARITY_REGION, default ap-southeast-2):
#   1 VPC, 1 subnet, 1 IGW + route table (NLB internet-facing needs it), 2 SGs-worth of rules on 1 SG,
#   1 internet-facing NLB (1 AZ, AWS-provided public IPv4 — not an EIP), 1 TCP target group,
#   1 t3.micro (no public IP, 8 GiB gp3 root, deleted on terminate). No NAT, no EIP, no KMS.
#   SG admits :8080 only from the VPC CIDR (health checks) and this runner's public /32.
#
# Cost (real, ~15–20 min then teardown), ap-southeast-2 list prices:
#   NLB ~$0.0252/h + NLCU ~$0.006/h, t3.micro ~$0.0132/h (per-second, 60 s min),
#   public IPv4 $0.005/h, gp3 8 GiB ≈ $0.0001/h  →  ≈ $0.02 per run (cap $0.10).
# Residuals after a clean teardown: none. NLB ENIs can linger ~1–5 min after
#   delete-load-balancer (no charge) — VPC delete retries for up to 5 min.
# Worst case if teardown fails: NLB + IPv4 + t3.micro + EBS keep billing
#   ≈ $1.10/day until deleted by hand; the leftover check fails loudly with IDs
#   (sweep by tag sw-parity-run=<run id>).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHECK_ID="nlb-dataplane"
if [[ -z "${PARITY_TARGET:-}" ]]; then
	[[ $# -gt 0 ]] || set -- --target local
	exec "$ROOT/bin/parity" run --id "$CHECK_ID" "$@"
fi
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
parity_run_id

APP_PORT=8080
LB_PORT=80
CIDR="10.231.0.0/16"
SUB_CIDR="10.231.1.0/24"
SHORT="${PARITY_RUN_ID#sw-par-}"
LB_NAME="swn-${SHORT}"
TG_NAME="swt-${SHORT}"
INSTANCE_TYPE="${STACKWRANGLER_PARITY_NLB_INSTANCE_TYPE:-t3.micro}"
MARKER="sw-nlb-ok-${PARITY_RUN_ID}"
TAGS="[{Key=sw-parity-run,Value=${PARITY_RUN_ID}},{Key=sw-parity-check,Value=${CHECK_ID}}]"

VPC="" SUB="" IGW="" RTB="" SG="" IID="" LB="" TG="" LIS="" UD=""
EIP_BEFORE=""

eip_ids() {
	aws ec2 describe-addresses --query 'Addresses[].AllocationId' --output text 2>/dev/null | tr '\t' '\n' | sort
}

teardown() {
	[[ -n "$LIS" ]] && aws elbv2 delete-listener --listener-arn "$LIS"
	if [[ -n "$LB" ]]; then
		aws elbv2 delete-load-balancer --load-balancer-arn "$LB"
		[[ "$PARITY_TARGET" == "real" ]] && aws elbv2 wait load-balancers-deleted --load-balancer-arns "$LB"
	fi
	[[ -n "$TG" ]] && parity_retry 6 10 aws elbv2 delete-target-group --target-group-arn "$TG"
	if [[ -n "$IID" ]]; then
		aws ec2 terminate-instances --instance-ids "$IID"
		[[ "$PARITY_TARGET" == "real" ]] && aws ec2 wait instance-terminated --instance-ids "$IID"
	fi
	[[ -n "$SG" ]] && parity_retry 12 10 aws ec2 delete-security-group --group-id "$SG"
	if [[ -n "$IGW" ]]; then
		aws ec2 detach-internet-gateway --internet-gateway-id "$IGW" --vpc-id "$VPC"
		aws ec2 delete-internet-gateway --internet-gateway-id "$IGW"
	fi
	[[ -n "$SUB" ]] && parity_retry 30 10 aws ec2 delete-subnet --subnet-id "$SUB"
	[[ -n "$RTB" ]] && aws ec2 delete-route-table --route-table-id "$RTB"
	[[ -n "$VPC" ]] && parity_retry 30 10 aws ec2 delete-vpc --vpc-id "$VPC"
	[[ -n "$UD" ]] && rm -f "$UD"
	return 0
}

leftovers() {
	local bad=0 out
	if [[ -n "$LB" ]] && out="$(aws elbv2 describe-load-balancers --load-balancer-arns "$LB" \
		--query 'LoadBalancers[].LoadBalancerArn' --output text 2>/dev/null)" && [[ -n "$out" && "$out" != "None" ]]; then
		echo "LEFTOVER NLB: ${out}" >&2
		bad=1
	fi
	if [[ -n "$TG" ]] && out="$(aws elbv2 describe-target-groups --target-group-arns "$TG" \
		--query 'TargetGroups[].TargetGroupArn' --output text 2>/dev/null)" && [[ -n "$out" && "$out" != "None" ]]; then
		echo "LEFTOVER target group: ${out}" >&2
		bad=1
	fi
	out="$(aws ec2 describe-instances --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down" \
		--query 'Reservations[].Instances[].InstanceId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER instance: ${out}" >&2; bad=1; }
	out="$(aws ec2 describe-vpcs --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		--query 'Vpcs[].VpcId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER VPC: ${out}" >&2; bad=1; }
	out="$(aws ec2 describe-internet-gateways --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		--query 'InternetGateways[].InternetGatewayId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER IGW: ${out}" >&2; bad=1; }
	out="$(comm -13 <(echo "$EIP_BEFORE") <(eip_ids) | tr '\n' ' ')"
	[[ -z "${out// /}" ]] || { echo "LEFTOVER EIP allocated during run: ${out}" >&2; bad=1; }
	return "$bad"
}

on_cleanup teardown
PARITY_LEFTOVER_CHECK=leftovers
EIP_BEFORE="$(eip_ids)"

if [[ "$PARITY_TARGET" == "real" ]]; then
	SCHEME="internet-facing"
	AMI="$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
		--query Parameter.Value --output text)"
	RUNNER_IP="$(curl -sf -m 8 https://checkip.amazonaws.com | tr -d '[:space:]' || true)"
	[[ "$RUNNER_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || parity_die "cannot resolve runner public IP (needed for a /32 SG rule)"
	AZ="$(aws ec2 describe-availability-zones --query 'AvailabilityZones[?State==`available`].ZoneName | [0]' --output text)"
else
	SCHEME="internal"
	AMI="ami-ubuntu-22.04"
	RUNNER_IP=""
	AZ="${PARITY_REGION}a"
fi
echo "==> run=${PARITY_RUN_ID} scheme=${SCHEME} ami=${AMI} type=${INSTANCE_TYPE}"

VPC="$(aws ec2 create-vpc --cidr-block "$CIDR" \
	--tag-specifications "ResourceType=vpc,Tags=${TAGS}" --query Vpc.VpcId --output text)"
SUB="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block "$SUB_CIDR" --availability-zone "$AZ" \
	--tag-specifications "ResourceType=subnet,Tags=${TAGS}" --query Subnet.SubnetId --output text)"
if [[ "$PARITY_TARGET" == "real" ]]; then
	IGW="$(aws ec2 create-internet-gateway \
		--tag-specifications "ResourceType=internet-gateway,Tags=${TAGS}" \
		--query InternetGateway.InternetGatewayId --output text)"
	aws ec2 attach-internet-gateway --internet-gateway-id "$IGW" --vpc-id "$VPC" >/dev/null
	RTB="$(aws ec2 create-route-table --vpc-id "$VPC" \
		--tag-specifications "ResourceType=route-table,Tags=${TAGS}" --query RouteTable.RouteTableId --output text)"
	aws ec2 create-route --route-table-id "$RTB" --destination-cidr-block 0.0.0.0/0 --gateway-id "$IGW" >/dev/null
	aws ec2 associate-route-table --route-table-id "$RTB" --subnet-id "$SUB" >/dev/null
fi

SG="$(aws ec2 create-security-group --group-name "${PARITY_RUN_ID}-tgt" --description "sw parity nlb target" \
	--vpc-id "$VPC" --tag-specifications "ResourceType=security-group,Tags=${TAGS}" --query GroupId --output text)"
aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port "$APP_PORT" --cidr "$CIDR" >/dev/null
if [[ -n "$RUNNER_IP" ]]; then
	aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port "$APP_PORT" --cidr "${RUNNER_IP}/32" >/dev/null
fi

UD="$(mktemp)"
cat >"$UD" <<EOF
#!/bin/bash
mkdir -p /opt/sw-nlb
echo "${MARKER}" > /opt/sw-nlb/index.html
cd /opt/sw-nlb && nohup python3 -m http.server ${APP_PORT} >/tmp/sw-nlb.log 2>&1 &
EOF

echo "==> target instance"
IID="$(aws ec2 run-instances --image-id "$AMI" --instance-type "$INSTANCE_TYPE" --count 1 \
	--subnet-id "$SUB" --security-group-ids "$SG" --no-associate-public-ip-address \
	--user-data "file://${UD}" \
	--tag-specifications "ResourceType=instance,Tags=${TAGS}" "ResourceType=volume,Tags=${TAGS}" \
	--query 'Instances[0].InstanceId' --output text)"
[[ -n "$IID" && "$IID" != "None" ]] || parity_die "RunInstances returned no id"
STATE=""
for _ in $(seq 1 60); do
	STATE="$(aws ec2 describe-instances --instance-ids "$IID" --query 'Reservations[0].Instances[0].State.Name' --output text)"
	[[ "$STATE" == "running" ]] && break
	sleep 5
done
[[ "$STATE" == "running" ]] || parity_die "instance ${IID} state=${STATE}"
parity_pass "instance ${IID} running"

echo "==> NLB + TCP target group"
TG="$(aws elbv2 create-target-group --name "$TG_NAME" --protocol TCP --port "$APP_PORT" \
	--vpc-id "$VPC" --target-type instance \
	--health-check-protocol TCP --health-check-interval-seconds 10 \
	--healthy-threshold-count 2 --unhealthy-threshold-count 2 \
	--tags "Key=sw-parity-run,Value=${PARITY_RUN_ID}" \
	--query 'TargetGroups[0].TargetGroupArn' --output text)"
aws elbv2 modify-target-group-attributes --target-group-arn "$TG" \
	--attributes Key=deregistration_delay.timeout_seconds,Value=0 >/dev/null
LB="$(aws elbv2 create-load-balancer --name "$LB_NAME" --type network --scheme "$SCHEME" \
	--subnets "$SUB" --tags "Key=sw-parity-run,Value=${PARITY_RUN_ID}" \
	--query 'LoadBalancers[0].LoadBalancerArn' --output text)"
LIS="$(aws elbv2 create-listener --load-balancer-arn "$LB" --protocol TCP --port "$LB_PORT" \
	--default-actions "Type=forward,TargetGroupArn=${TG}" \
	--query 'Listeners[0].ListenerArn' --output text)"
aws elbv2 register-targets --target-group-arn "$TG" --targets "Id=${IID},Port=${APP_PORT}" >/dev/null
DNS="$(aws elbv2 describe-load-balancers --load-balancer-arns "$LB" --query 'LoadBalancers[0].DNSName' --output text)"
echo "nlb dns=${DNS}"

if [[ "$PARITY_TARGET" == "real" ]]; then
	for _ in $(seq 1 60); do
		st="$(aws elbv2 describe-load-balancers --load-balancer-arns "$LB" --query 'LoadBalancers[0].State.Code' --output text)"
		[[ "$st" == "active" ]] && break
		sleep 10
	done
	[[ "$st" == "active" ]] || parity_die "NLB state=${st}"
	PROBE_HOST="$DNS"
else
	LS="$(docker compose -f "$ROOT/docker-compose.yml" ps -q localstack 2>/dev/null || true)"
	[[ -n "$LS" ]] || parity_die "LocalEmu not up"
	PROBE_HOST=""
	for _ in $(seq 1 40); do
		PROBE_HOST="$(docker inspect "$LS" -f "{{(index .NetworkSettings.Networks \"localemu-vpc-${VPC}\").IPAddress}}" 2>/dev/null || true)"
		[[ -n "$PROBE_HOST" && "$PROBE_HOST" != "<no value>" ]] && break
		PROBE_HOST=""
		sleep 1
	done
	[[ -n "$PROBE_HOST" ]] || parity_die "LocalEmu never joined localemu-vpc-${VPC}"
fi

# Prints the HTTP body from the NLB listener (empty on any failure).
probe() {
	local script
	script='
import http.client, sys
try:
    c = http.client.HTTPConnection(sys.argv[1], int(sys.argv[2]), timeout=6)
    c.request("GET", "/index.html")
    r = c.getresponse()
    print(r.read().decode(errors="replace").strip())
except Exception:
    print("")
'
	if [[ "$PARITY_TARGET" == "real" ]]; then
		python3 -c "$script" "$PROBE_HOST" "$LB_PORT"
	else
		docker exec "$LS" /opt/code/localemu/.venv/bin/python -c "$script" "$PROBE_HOST" "$LB_PORT"
	fi
}

echo "==> target health"
HEALTH=""
for i in $(seq 1 60); do
	HEALTH="$(aws elbv2 describe-target-health --target-group-arn "$TG" \
		--query 'TargetHealthDescriptions[0].TargetHealth.State' --output text 2>/dev/null || echo unknown)"
	echo "health try=${i} state=${HEALTH}"
	[[ "$HEALTH" == "healthy" ]] && break
	sleep 10
done
[[ "$HEALTH" == "healthy" ]] || parity_die "target never healthy (${HEALTH})"
parity_pass "instance target healthy"

BODY=""
for _ in $(seq 1 30); do
	BODY="$(probe)"
	[[ "$BODY" == "$MARKER" ]] && break
	sleep 5
done
[[ "$BODY" == "$MARKER" ]] || parity_die "NLB did not serve marker (got '${BODY}')"
parity_pass "NLB TCP :${LB_PORT} → ${IID}:${APP_PORT} served run marker"

echo "==> sad: deregister target → listener stops serving"
aws elbv2 deregister-targets --target-group-arn "$TG" --targets "Id=${IID},Port=${APP_PORT}" >/dev/null
GONE=0
for _ in $(seq 1 36); do
	BODY="$(probe)"
	if [[ "$BODY" != "$MARKER" ]]; then
		GONE=1
		break
	fi
	sleep 5
done
[[ "$GONE" == "1" ]] || parity_die "NLB still served marker 180s after deregister (delay=0)"
parity_pass "deregistered target no longer reachable via NLB"

parity_finish
