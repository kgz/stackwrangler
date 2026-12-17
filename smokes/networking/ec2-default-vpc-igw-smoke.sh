#!/usr/bin/env bash
# Default VPC matches real AWS: an attached IGW and a 0.0.0.0/0 → IGW route in
# its main route table (the architecture map flags public subnets without one).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
export AWS_ACCESS_KEY_ID="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
export AWS_SECRET_ACCESS_KEY="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
export AWS_DEFAULT_REGION="$REGION"
unset AWS_PROFILE AWS_SESSION_TOKEN || true

aws() {
	command aws --endpoint-url "$EP" --region "$REGION" \
		--cli-connect-timeout 10 --cli-read-timeout 60 "$@"
}

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

VPC="$(aws ec2 describe-vpcs --filters Name=is-default,Values=true \
	--query 'Vpcs[0].VpcId' --output text)"
[[ -n "$VPC" && "$VPC" != "None" ]] || fail "no default VPC"

IGW="$(aws ec2 describe-internet-gateways \
	--filters "Name=attachment.vpc-id,Values=$VPC" \
	--query 'InternetGateways[0].InternetGatewayId' --output text)"
[[ -n "$IGW" && "$IGW" != "None" ]] || fail "default VPC $VPC has no attached IGW"

ROUTE_GW="$(aws ec2 describe-route-tables \
	--filters "Name=vpc-id,Values=$VPC" "Name=association.main,Values=true" \
	--query "RouteTables[0].Routes[?DestinationCidrBlock=='0.0.0.0/0'].GatewayId | [0]" \
	--output text)"
[[ "$ROUTE_GW" == "$IGW" ]] || fail "main route table default route is '$ROUTE_GW', want $IGW"

echo "OK: default VPC $VPC has $IGW and 0.0.0.0/0 → $IGW"
