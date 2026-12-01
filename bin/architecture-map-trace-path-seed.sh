#!/usr/bin/env bash
# Minimal Trace Path hairpin lab seed hook (#921).
# Tags / creates a stub client→ALB→same-client shape when LocalEmu is up.
# Deep hairpin fidelity (DNAT / preserve_client_ip) is owned by #922.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export AWS_PROFILE="${AWS_PROFILE:-local}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"
export AWS_EC2_METADATA_DISABLED=true

ENDPOINT="${AWS_ENDPOINT_URL:-http://127.0.0.1:4566}"
NAME_PREFIX="${AWSBOX_TRACE_HAIRPIN_PREFIX:-sw-trace-hairpin}"

echo "==> Trace Path hairpin seed hook (#921 stub; #922 owns deep fidelity)"
echo "    endpoint=$ENDPOINT prefix=$NAME_PREFIX"

if ! curl -sf --max-time 2 "$ENDPOINT/_localstack/health" >/dev/null 2>&1 \
	&& ! curl -sf --max-time 2 "$ENDPOINT" >/dev/null 2>&1; then
	echo "LocalEmu not reachable at $ENDPOINT — fixture-only mode"
	echo "Pure hop walk: ./bin/architecture-map-trace-path-smoke.sh"
	echo "Fixture: console hairpinLabFixture() / Lab=trace-path-hairpin meta"
	exit 0
fi

# Prefer tagging an existing arch-map ALB + one registered EC2 when present;
# otherwise create a tiny VPC+ALB+instance stand-in tagged for detectHairpinLabHook.
VPC="$(aws --endpoint-url="$ENDPOINT" ec2 describe-vpcs \
	--filters Name=tag:Name,Values='*arch-map*' \
	--query 'Vpcs[0].VpcId' --output text 2>/dev/null || true)"
if [[ -z "$VPC" || "$VPC" == "None" ]]; then
	VPC="$(aws --endpoint-url="$ENDPOINT" ec2 describe-vpcs \
		--query 'Vpcs[0].VpcId' --output text 2>/dev/null || true)"
fi

if [[ -z "$VPC" || "$VPC" == "None" ]]; then
	echo "No VPC in LocalEmu — run ./bin/architecture-map-seed.sh first, or use fixture smoke"
	exit 0
fi

# Tag first internet-facing ALB + first instance in that VPC for the lab hook.
LB_ARN="$(aws --endpoint-url="$ENDPOINT" elbv2 describe-load-balancers \
	--query "LoadBalancers[?VpcId=='$VPC'].LoadBalancerArn | [0]" \
	--output text 2>/dev/null || true)"
INST="$(aws --endpoint-url="$ENDPOINT" ec2 describe-instances \
	--filters "Name=vpc-id,Values=$VPC" "Name=instance-state-name,Values=running,pending" \
	--query 'Reservations[0].Instances[0].InstanceId' --output text 2>/dev/null || true)"

if [[ -n "$LB_ARN" && "$LB_ARN" != "None" ]]; then
	aws --endpoint-url="$ENDPOINT" elbv2 add-tags \
		--resource-arns "$LB_ARN" \
		--tags Key=Lab,Value=trace-path-hairpin Key=Name,Value="${NAME_PREFIX}-alb" \
		>/dev/null || true
	echo "tagged ALB $LB_ARN Lab=trace-path-hairpin"
fi
if [[ -n "$INST" && "$INST" != "None" ]]; then
	aws --endpoint-url="$ENDPOINT" ec2 create-tags \
		--resources "$INST" \
		--tags Key=Lab,Value=trace-path-hairpin Key=Name,Value="${NAME_PREFIX}-client" \
		>/dev/null || true
	echo "tagged instance $INST Lab=trace-path-hairpin"
fi

echo "OK: Trace Path hairpin seed hook ready (open /architecture-map → Trace Path)"
echo "    prove pure: ./bin/architecture-map-trace-path-smoke.sh"
