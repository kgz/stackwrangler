#!/usr/bin/env bash
# Trace Path / reachability lab (#921–#924, #930) on LocalEmu — own VPC, never
# the platform seed's (arch-map-vpc). Every resource carries
# awsbox:architecture-map=1 + awsbox:lab-scope=trace-path; `--down` removes them.
#
#   ./bin/architecture-map-trace-path-seed.sh          # create (idempotent)
#   ./bin/architecture-map-trace-path-seed.sh --down   # remove the lab
#
# The map reads real SG / route-table / LB-attribute data, so the lab builds
# the real shapes. Expected findings on /architecture:
#   NLB self-connection : Trace Path A=B on a registered target (preserve on)
#   SG mismatch         : sw-trace-sg-alb → target SG lacks the LB SG / port
#   cross-zone empty AZ : sw-trace-cz-nlb has a zone with no targets — only flagged
#                         once some target is healthy; LocalEmu targets stay unhealthy
#                         (AWS fails open), so fixtures cover this one, not the live lab
#   fake-public subnet  : named public, no IGW route; instance has no public IP
#   NAT blackhole       : private subnet with an instance and no 0.0.0.0/0 route
#   NAT no EIP          : public NAT without an Elastic IP
# Healthy controls (no badge): ALB with a matching SG, public subnet with IGW.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/bin/stackwrangler-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT}"
REGION="${STACKWRANGLER_REGION}"
P="sw-trace"
SCOPE_KEY="awsbox:lab-scope"
SCOPE_VAL="trace-path"
MAP_TAG="awsbox:architecture-map"
AZ_A="${REGION}a"
AZ_B="${REGION}b"

export AWS_ACCESS_KEY_ID="$STACKWRANGLER_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$STACKWRANGLER_SECRET_KEY"
export AWS_DEFAULT_REGION="$REGION"
export AWS_EC2_METADATA_DISABLED=true

aws() {
	command aws --endpoint-url="$EP" "$@"
}

have() { [[ -n "${1:-}" && "$1" != "None" ]]; }

if ! curl -sf --max-time 2 "$EP" >/dev/null 2>&1; then
	echo "error: LocalEmu not reachable at $EP (start the stack first)" >&2
	echo "pure checks: ./bin/architecture-map-trace-path-smoke.sh" >&2
	exit 1
fi

# ---------------------------------------------------------------- teardown
down() {
	echo "==> removing Trace Path lab ($SCOPE_KEY=$SCOPE_VAL) on $EP"
	local arn
	for arn in $(aws elbv2 describe-load-balancers \
		--query "LoadBalancers[?starts_with(LoadBalancerName, '${P}-')].LoadBalancerArn" --output text); do
		for l in $(aws elbv2 describe-listeners --load-balancer-arn "$arn" \
			--query 'Listeners[].ListenerArn' --output text); do
			aws elbv2 delete-listener --listener-arn "$l"
		done
		aws elbv2 delete-load-balancer --load-balancer-arn "$arn"
		echo "  deleted lb $arn"
	done
	for arn in $(aws elbv2 describe-target-groups \
		--query "TargetGroups[?starts_with(TargetGroupName, '${P}-')].TargetGroupArn" --output text); do
		aws elbv2 delete-target-group --target-group-arn "$arn"
		echo "  deleted tg $arn"
	done

	local ids
	ids="$(aws ec2 describe-instances \
		--filters "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped" \
		--query 'Reservations[].Instances[].InstanceId' --output text)"
	if [[ -n "$ids" ]]; then
		# shellcheck disable=SC2086
		aws ec2 terminate-instances --instance-ids $ids >/dev/null
		echo "  terminated $ids"
	fi

	local nat
	for nat in $(aws ec2 describe-nat-gateways \
		--filter "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		--query 'NatGateways[?State!=`deleted`].NatGatewayId' --output text); do
		aws ec2 delete-nat-gateway --nat-gateway-id "$nat" >/dev/null
		echo "  deleted nat $nat"
	done
	local alloc
	for alloc in $(aws ec2 describe-addresses \
		--filters "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		--query 'Addresses[].AllocationId' --output text); do
		aws ec2 release-address --allocation-id "$alloc"
		echo "  released eip $alloc"
	done

	local rtb assoc
	for rtb in $(aws ec2 describe-route-tables \
		--filters "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		--query 'RouteTables[].RouteTableId' --output text); do
		for assoc in $(aws ec2 describe-route-tables --route-table-ids "$rtb" \
			--query 'RouteTables[0].Associations[?Main==`false`].RouteTableAssociationId' --output text); do
			aws ec2 disassociate-route-table --association-id "$assoc"
		done
		aws ec2 delete-route-table --route-table-id "$rtb"
		echo "  deleted rtb $rtb"
	done

	local vpc igw sub sg
	for vpc in $(aws ec2 describe-vpcs \
		--filters "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		--query 'Vpcs[].VpcId' --output text); do
		for igw in $(aws ec2 describe-internet-gateways \
			--filters "Name=attachment.vpc-id,Values=$vpc" \
			--query 'InternetGateways[].InternetGatewayId' --output text); do
			aws ec2 detach-internet-gateway --internet-gateway-id "$igw" --vpc-id "$vpc"
			aws ec2 delete-internet-gateway --internet-gateway-id "$igw"
			echo "  deleted igw $igw"
		done
		for sub in $(aws ec2 describe-subnets --filters "Name=vpc-id,Values=$vpc" \
			--query 'Subnets[].SubnetId' --output text); do
			aws ec2 delete-subnet --subnet-id "$sub"
			echo "  deleted subnet $sub"
		done
		for sg in $(aws ec2 describe-security-groups --filters "Name=vpc-id,Values=$vpc" \
			--query 'SecurityGroups[?GroupName!=`default`].GroupId' --output text); do
			aws ec2 delete-security-group --group-id "$sg"
			echo "  deleted sg $sg"
		done
		aws ec2 delete-vpc --vpc-id "$vpc"
		echo "  deleted vpc $vpc"
	done
	echo "OK: Trace Path lab removed"
}

if [[ "${1:-}" == "--down" ]]; then
	down
	exit 0
fi

# ------------------------------------------------------------------ helpers
# tags TYPE NAME LAB → --tag-specifications value
tagspec() {
	printf 'ResourceType=%s,Tags=[{Key=Name,Value=%s},{Key=Lab,Value=%s},{Key=%s,Value=1},{Key=%s,Value=%s}]' \
		"$1" "$2" "$3" "$MAP_TAG" "$SCOPE_KEY" "$SCOPE_VAL"
}

elb_tags() {
	printf 'Key=Name,Value=%s Key=Lab,Value=%s Key=%s,Value=1 Key=%s,Value=%s' \
		"$1" "$2" "$MAP_TAG" "$SCOPE_KEY" "$SCOPE_VAL"
}

by_name() { # ec2-describe-cmd resource name query
	aws ec2 "$1" --filters "Name=tag:Name,Values=$3" "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		--query "$2" --output text
}

ensure_vpc() {
	local id
	id="$(by_name describe-vpcs 'Vpcs[0].VpcId' "${P}-vpc")"
	if ! have "$id"; then
		id="$(aws ec2 create-vpc --cidr-block 10.92.0.0/16 \
			--tag-specifications "$(tagspec vpc "${P}-vpc" trace-path)" \
			--query 'Vpc.VpcId' --output text)"
	fi
	echo "$id"
}

ensure_subnet() { # name cidr az lab
	local id
	id="$(by_name describe-subnets 'Subnets[0].SubnetId' "$1")"
	if ! have "$id"; then
		id="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block "$2" \
			--availability-zone "$3" \
			--tag-specifications "$(tagspec subnet "$1" "$4")" \
			--query 'Subnet.SubnetId' --output text)"
	fi
	echo "$id"
}

ensure_sg() { # name lab
	local id
	id="$(aws ec2 describe-security-groups \
		--filters "Name=vpc-id,Values=$VPC" "Name=group-name,Values=$1" \
		--query 'SecurityGroups[0].GroupId' --output text)"
	if ! have "$id"; then
		id="$(aws ec2 create-security-group --group-name "$1" \
			--description "Trace Path lab $2" --vpc-id "$VPC" \
			--tag-specifications "$(tagspec security-group "$1" "$2")" \
			--query GroupId --output text)"
	fi
	echo "$id"
}

# One instance per role: never reuse another role's instance.
ensure_instance() { # name subnet sg lab
	local id
	id="$(aws ec2 describe-instances \
		--filters "Name=tag:Name,Values=$1" "Name=tag:${SCOPE_KEY},Values=${SCOPE_VAL}" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped" \
		--query 'Reservations[].Instances[]|[0].InstanceId' --output text)"
	if ! have "$id"; then
		id="$(aws ec2 run-instances --image-id ami-awsbox-edge --instance-type t3.micro \
			--subnet-id "$2" --security-group-ids "$3" \
			--tag-specifications "$(tagspec instance "$1" "$4")" \
			--query 'Instances[0].InstanceId' --output text)"
	fi
	echo "$id"
}

ensure_tg() { # name protocol port lab
	local arn
	arn="$(aws elbv2 describe-target-groups --names "$1" \
		--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
	if ! have "$arn"; then
		# shellcheck disable=SC2046
		arn="$(aws elbv2 create-target-group --name "$1" --protocol "$2" --port "$3" \
			--vpc-id "$VPC" --target-type instance \
			--tags $(elb_tags "$1" "$4") \
			--query 'TargetGroups[0].TargetGroupArn' --output text)"
	fi
	echo "$arn"
}

ensure_lb() { # name type lab subnets... (SGs via LB_SGS)
	local name="$1" type="$2" lab="$3"
	shift 3
	local arn
	arn="$(aws elbv2 describe-load-balancers --names "$name" \
		--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
	if ! have "$arn"; then
		local sgargs=()
		if [[ -n "${LB_SGS:-}" ]]; then sgargs=(--security-groups $LB_SGS); fi
		# shellcheck disable=SC2046
		arn="$(aws elbv2 create-load-balancer --name "$name" --type "$type" --scheme internal \
			--subnets "$@" "${sgargs[@]}" \
			--tags $(elb_tags "$name" "$lab") \
			--query 'LoadBalancers[0].LoadBalancerArn' --output text)"
	fi
	echo "$arn"
}

ensure_listener() { # lb-arn protocol port tg-arn
	local l
	l="$(aws elbv2 describe-listeners --load-balancer-arn "$1" \
		--query "Listeners[?Port==\`$3\`]|[0].ListenerArn" --output text)"
	if ! have "$l"; then
		aws elbv2 create-listener --load-balancer-arn "$1" --protocol "$2" --port "$3" \
			--default-actions "Type=forward,TargetGroupArn=$4" >/dev/null
	fi
}

register() { # tg-arn instance port
	aws elbv2 register-targets --target-group-arn "$1" --targets "Id=$2,Port=$3"
}

echo "==> Trace Path lab on $EP (own VPC ${P}-vpc, scope $SCOPE_KEY=$SCOPE_VAL)"

VPC="$(ensure_vpc)"
echo "  vpc $VPC"

# ----------------------------------------------------------------- network
IGW="$(aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC" \
	--query 'InternetGateways[0].InternetGatewayId' --output text)"
if ! have "$IGW"; then
	IGW="$(aws ec2 create-internet-gateway \
		--tag-specifications "$(tagspec internet-gateway "${P}-igw" trace-path)" \
		--query 'InternetGateway.InternetGatewayId' --output text)"
	aws ec2 attach-internet-gateway --internet-gateway-id "$IGW" --vpc-id "$VPC"
fi
echo "  igw $IGW"

SUB_PUB="$(ensure_subnet "${P}-public-a" 10.92.1.0/24 "$AZ_A" healthy-public)"
SUB_FAKE="$(ensure_subnet "${P}-fake-public-a" 10.92.2.0/24 "$AZ_A" fake-public)"
SUB_APP_A="$(ensure_subnet "${P}-app-a" 10.92.3.0/24 "$AZ_A" trace-path)"
SUB_APP_B="$(ensure_subnet "${P}-app-b" 10.92.4.0/24 "$AZ_B" trace-path)"
SUB_HOLE="$(ensure_subnet "${P}-hole-a" 10.92.5.0/24 "$AZ_A" nat-blackhole)"
echo "  subnets pub=$SUB_PUB fake=$SUB_FAKE app-a=$SUB_APP_A app-b=$SUB_APP_B hole=$SUB_HOLE"
for s in "$SUB_PUB" "$SUB_FAKE"; do
	aws ec2 modify-subnet-attribute --subnet-id "$s" --map-public-ip-on-launch
done

ensure_rtb() { # name lab
	local id
	id="$(by_name describe-route-tables 'RouteTables[0].RouteTableId' "$1")"
	if ! have "$id"; then
		id="$(aws ec2 create-route-table --vpc-id "$VPC" \
			--tag-specifications "$(tagspec route-table "$1" "$2")" \
			--query 'RouteTable.RouteTableId' --output text)"
	fi
	echo "$id"
}
associate() { # rtb subnet
	local cur
	cur="$(aws ec2 describe-route-tables --route-table-ids "$1" \
		--query "RouteTables[0].Associations[?SubnetId=='$2'].RouteTableAssociationId" --output text)"
	if ! have "$cur"; then
		aws ec2 associate-route-table --route-table-id "$1" --subnet-id "$2" >/dev/null
	fi
}

# Default route → target. create-route only: the emulator's replace-route
# stores a target-less route, so an existing 0.0.0.0/0 is deleted first.
set_default_route() { # rtb target-flag target-id
	local has
	has="$(aws ec2 describe-route-tables --route-table-ids "$1" \
		--query 'length(RouteTables[0].Routes[?DestinationCidrBlock==`0.0.0.0/0`])' --output text)"
	if [[ "$has" -gt 0 ]]; then
		aws ec2 delete-route --route-table-id "$1" --destination-cidr-block 0.0.0.0/0
	fi
	aws ec2 create-route --route-table-id "$1" --destination-cidr-block 0.0.0.0/0 "$2" "$3" >/dev/null
}

RTB_PUB="$(ensure_rtb "${P}-rtb-public" healthy-public)"
set_default_route "$RTB_PUB" --gateway-id "$IGW"
associate "$RTB_PUB" "$SUB_PUB"

# Public NAT with an Elastic IP (healthy) and one without (finding).
EIP="$(aws ec2 describe-addresses --filters "Name=tag:Name,Values=${P}-eip" \
	--query 'Addresses[0].AllocationId' --output text)"
if ! have "$EIP"; then
	EIP="$(aws ec2 allocate-address --domain vpc \
		--tag-specifications "$(tagspec elastic-ip "${P}-eip" healthy-public)" \
		--query AllocationId --output text)"
fi
ensure_nat() { # name connectivity lab [allocation]
	local id
	# The emulator ignores tag filters on NAT gateways: match client-side.
	id="$(aws ec2 describe-nat-gateways \
		--query "NatGateways[?State!='deleted' && Tags[?Key=='Name' && Value=='$1']]|[0].NatGatewayId" --output text)"
	if ! have "$id"; then
		local alloc=()
		if [[ -n "${4:-}" ]]; then alloc=(--allocation-id "$4"); fi
		id="$(aws ec2 create-nat-gateway --subnet-id "$SUB_PUB" --connectivity-type "$2" \
			"${alloc[@]}" --tag-specifications "$(tagspec natgateway "$1" "$3")" \
			--query 'NatGateway.NatGatewayId' --output text)"
	fi
	echo "$id"
}
NAT_OK="$(ensure_nat "${P}-nat" public healthy-public "$EIP")"
NAT_NOEIP="$(ensure_nat "${P}-nat-no-eip" public nat-no-eip)"
echo "  nat ok=$NAT_OK no-eip=$NAT_NOEIP eip=$EIP"

RTB_APP="$(ensure_rtb "${P}-rtb-app" trace-path)"
set_default_route "$RTB_APP" --nat-gateway-id "$NAT_OK"
associate "$RTB_APP" "$SUB_APP_A"
associate "$RTB_APP" "$SUB_APP_B"
# fake-public and hole subnets keep the VPC main table: no 0.0.0.0/0 route.

# ---------------------------------------------------------- security groups
SG_LB="$(ensure_sg "${P}-sg-lb" trace-path-sg-mismatch)"
SG_OK="$(ensure_sg "${P}-sg-target-ok" trace-path-sg-mismatch)"
SG_BAD="$(ensure_sg "${P}-sg-target-bad" trace-path-sg-mismatch)"
SG_NLB="$(ensure_sg "${P}-sg-nlb-target" nlb-preserve-client-ip)"
SG_OPEN="$(ensure_sg "${P}-sg-open" trace-path)"
allow() { # sg args...
	local sg="$1" out
	shift
	# Re-running hits InvalidPermission.Duplicate; anything else is a failure.
	if ! out="$(aws ec2 authorize-security-group-ingress --group-id "$sg" "$@" 2>&1)"; then
		[[ "$out" == *InvalidPermission.Duplicate* ]] || { echo "$out" >&2; exit 1; }
	fi
}
# Belt and braces: confirm the rule landed (the emulator may drop fields).
has_rule() { # sg port
	[[ "$(aws ec2 describe-security-groups --group-ids "$1" \
		--query "length(SecurityGroups[0].IpPermissions[?FromPort==\`$2\`])" --output text)" -gt 0 ]]
}
allow "$SG_LB" --protocol tcp --port 80 --cidr 0.0.0.0/0
has_rule "$SG_LB" 80 || { echo "error: sg-lb ingress missing" >&2; exit 1; }
allow "$SG_OK" --protocol tcp --port 80 --source-group "$SG_LB"
has_rule "$SG_OK" 80 || { echo "error: sg-target-ok ingress missing" >&2; exit 1; }
# target-bad admits SSH only: the ALB cannot reach port 80.
allow "$SG_BAD" --protocol tcp --port 22 --cidr 10.92.0.0/16
has_rule "$SG_BAD" 22 || { echo "error: sg-target-bad ingress missing" >&2; exit 1; }
# Client IP is preserved: targets see the caller, so admit the VPC on 80.
allow "$SG_NLB" --protocol tcp --port 80 --cidr 10.92.0.0/16
has_rule "$SG_NLB" 80 || { echo "error: sg-nlb-target ingress missing" >&2; exit 1; }
allow "$SG_OPEN" --protocol -1 --cidr 0.0.0.0/0
echo "  sgs lb=$SG_LB ok=$SG_OK bad=$SG_BAD open=$SG_OPEN"

# --------------------------------------------------------------- instances
I_NLB_SELF="$(ensure_instance "${P}-nlb-self" "$SUB_APP_A" "$SG_NLB" nlb-preserve-client-ip)"
I_NLB_OTHER="$(ensure_instance "${P}-nlb-other" "$SUB_APP_A" "$SG_NLB" nlb-preserve-client-ip)"
I_ALB_OK="$(ensure_instance "${P}-alb-ok" "$SUB_APP_A" "$SG_OK" trace-path-sg-mismatch)"
I_ALB_BAD="$(ensure_instance "${P}-alb-bad" "$SUB_APP_A" "$SG_BAD" trace-path-sg-mismatch)"
I_CZ="$(ensure_instance "${P}-cz-target-a" "$SUB_APP_A" "$SG_OPEN" trace-path-cross-zone)"
I_FAKE="$(ensure_instance "${P}-fake-web" "$SUB_FAKE" "$SG_OPEN" fake-public)"
I_HOLE="$(ensure_instance "${P}-hole-app" "$SUB_HOLE" "$SG_OPEN" nat-blackhole)"
echo "  instances nlb=$I_NLB_SELF,$I_NLB_OTHER alb=$I_ALB_OK,$I_ALB_BAD cz=$I_CZ fake=$I_FAKE hole=$I_HOLE"

# ------------------------------------------------------------ load balancers
# NLB: two instance targets, preserve_client_ip on, single zone (so no
# cross-zone finding). A target calling this NLB is dropped when it picks itself.
LB_SGS=""
NLB="$(ensure_lb "${P}-nlb" network nlb-preserve-client-ip "$SUB_APP_A")"
TG_NLB="$(ensure_tg "${P}-nlb-tg" TCP 80 nlb-preserve-client-ip)"
aws elbv2 modify-target-group-attributes --target-group-arn "$TG_NLB" \
	--attributes Key=preserve_client_ip.enabled,Value=true >/dev/null
ensure_listener "$NLB" TCP 80 "$TG_NLB"
register "$TG_NLB" "$I_NLB_SELF" 80
register "$TG_NLB" "$I_NLB_OTHER" 80
echo "  nlb $NLB (preserve_client_ip on, 2 targets)"

# ALB with a matching target SG (healthy) and one without (SG mismatch).
LB_SGS="$SG_LB"
ALB="$(ensure_lb "${P}-sg-alb" application trace-path-sg-mismatch "$SUB_APP_A" "$SUB_APP_B")"
TG_ALB_OK="$(ensure_tg "${P}-sg-tg-ok" HTTP 80 trace-path-sg-mismatch)"
TG_ALB_BAD="$(ensure_tg "${P}-sg-tg-bad" HTTP 80 trace-path-sg-mismatch)"
ensure_listener "$ALB" HTTP 80 "$TG_ALB_OK"
# A target group joins an LB only through a listener: second port for the bad one.
ensure_listener "$ALB" HTTP 8080 "$TG_ALB_BAD"
register "$TG_ALB_OK" "$I_ALB_OK" 80
register "$TG_ALB_BAD" "$I_ALB_BAD" 80
echo "  alb $ALB (healthy tg + SG-mismatch tg)"

# NLB over two AZs with cross-zone off and targets in only one of them.
LB_SGS=""
CZ_NLB="$(ensure_lb "${P}-cz-nlb" network trace-path-cross-zone "$SUB_APP_A" "$SUB_APP_B")"
aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$CZ_NLB" \
	--attributes Key=load_balancing.cross_zone.enabled,Value=false >/dev/null
TG_CZ="$(ensure_tg "${P}-cz-tg" TCP 80 trace-path-cross-zone)"
ensure_listener "$CZ_NLB" TCP 80 "$TG_CZ"
register "$TG_CZ" "$I_CZ" 80
echo "  cz-nlb $CZ_NLB (cross-zone off, targets only in $AZ_A)"

echo "OK: Trace Path lab ready — open /architecture; remove with --down"
echo "    prove pure: ./bin/architecture-map-trace-path-smoke.sh"
echo "    fixtures:   testdata/architecture-map/trace-path-*.fixture.json"
