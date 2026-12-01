#!/usr/bin/env bash
# Trace Path hairpin lab seed (#921 / #922).
# Creates / tags ALB same-host hairpin + NLB preserve_client_ip loopback
# topology so detectHairpinRisks + Trace Path can stamp blocked hop badges.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/bin/stackwrangler-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT}"
REGION="${STACKWRANGLER_REGION}"
NAME_PREFIX="${AWSBOX_TRACE_HAIRPIN_PREFIX:-sw-trace-hairpin}"
NLB_PREFIX="${AWSBOX_TRACE_NLB_PREFIX:-sw-trace-nlb}"
HOST_ID="${AWSBOX_TRACE_HAIRPIN_HOST:-host-hairpin-lab}"
ENI_ID="${AWSBOX_TRACE_HAIRPIN_ENI:-eni-hairpin-lab}"

export AWS_ACCESS_KEY_ID="$STACKWRANGLER_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$STACKWRANGLER_SECRET_KEY"
export AWS_DEFAULT_REGION="$REGION"
export AWS_EC2_METADATA_DISABLED=true

echo "==> Trace Path hairpin seed (#922 ALB + NLB preserve_client_ip)"
echo "    endpoint=$EP alb=$NAME_PREFIX nlb=$NLB_PREFIX"

if ! curl -sf --max-time 2 "$EP/_localstack/health" >/dev/null 2>&1 \
	&& ! curl -sf --max-time 2 "$EP" >/dev/null 2>&1; then
	echo "LocalEmu not reachable at $EP — fixture-only mode"
	echo "Pure hop walk: ./bin/architecture-map-trace-path-smoke.sh"
	echo "Fixtures: hairpinLabFixture() / nlbPreserveClientIpFixture()"
	echo "testdata: testdata/architecture-map/trace-path-hairpin.fixture.json"
	exit 0
fi

aws() {
	command aws --endpoint-url="$EP" "$@"
}

VPC="$(aws ec2 describe-vpcs \
	--filters Name=tag:Name,Values='*arch-map*' \
	--query 'Vpcs[0].VpcId' --output text 2>/dev/null || true)"
if [[ -z "$VPC" || "$VPC" == "None" ]]; then
	VPC="$(aws ec2 describe-vpcs \
		--query 'Vpcs[0].VpcId' --output text 2>/dev/null || true)"
fi

if [[ -z "$VPC" || "$VPC" == "None" ]]; then
	echo "No VPC in LocalEmu — creating minimal hairpin VPC"
	VPC="$(aws ec2 create-vpc --cidr-block 10.92.0.0/16 \
		--tag-specifications "ResourceType=vpc,Tags=[{Key=Name,Value=${NAME_PREFIX}-vpc},{Key=Lab,Value=trace-path-hairpin}]" \
		--query 'Vpc.VpcId' --output text)"
	echo "  vpc $VPC"
fi

SUB="$(aws ec2 describe-subnets \
	--filters "Name=vpc-id,Values=$VPC" \
	--query 'Subnets[0].SubnetId' --output text 2>/dev/null || true)"
if [[ -z "$SUB" || "$SUB" == "None" ]]; then
	SUB="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block 10.92.1.0/24 \
		--tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=${NAME_PREFIX}-subnet}]" \
		--query 'Subnet.SubnetId' --output text)"
	echo "  subnet $SUB"
fi

SG="$(aws ec2 describe-security-groups \
	--filters "Name=vpc-id,Values=$VPC" "Name=group-name,Values=${NAME_PREFIX}-sg" \
	--query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
if [[ -z "$SG" || "$SG" == "None" ]]; then
	SG="$(aws ec2 create-security-group --group-name "${NAME_PREFIX}-sg" \
		--description "Trace Path hairpin lab" --vpc-id "$VPC" \
		--query GroupId --output text 2>/dev/null || true)"
	if [[ -n "$SG" && "$SG" != "None" ]]; then
		aws ec2 authorize-security-group-ingress --group-id "$SG" \
			--protocol tcp --port 80 --cidr 0.0.0.0/0 >/dev/null 2>&1 || true
		echo "  sg $SG"
	fi
fi

ensure_instance() {
	local name="$1" lab="$2"
	local existing
	existing="$(aws ec2 describe-instances \
		--filters "Name=tag:Name,Values=${name}" \
		"Name=instance-state-name,Values=pending,running,stopped" \
		--query 'Reservations[0].Instances[0].InstanceId' --output text 2>/dev/null || true)"
	if [[ -n "$existing" && "$existing" != "None" ]]; then
		aws ec2 create-tags --resources "$existing" \
			--tags \
			"Key=Lab,Value=${lab}" \
			"Key=Name,Value=${name}" \
			"Key=awsbox:same-host,Value=${HOST_ID}" \
			"Key=awsbox:eni,Value=${ENI_ID}" \
			>/dev/null 2>&1 || true
		echo "  ec2 $existing $name (tagged)" >&2
		printf '%s\n' "$existing"
		return 0
	fi
	local iid
	iid="$(aws ec2 run-instances \
		--image-id ami-awsbox-edge \
		--instance-type t3.micro \
		--subnet-id "$SUB" \
		${SG:+--security-group-ids "$SG"} \
		--tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=${name}},{Key=Lab,Value=${lab}},{Key=awsbox:same-host,Value=${HOST_ID}},{Key=awsbox:eni,Value=${ENI_ID}}]" \
		--query 'Instances[0].InstanceId' --output text 2>/dev/null || true)"
	if [[ -n "$iid" && "$iid" != "None" ]]; then
		echo "  ec2 $iid $name" >&2
		printf '%s\n' "$iid"
		return 0
	fi
	# Fall back to first running instance in VPC
	iid="$(aws ec2 describe-instances \
		--filters "Name=vpc-id,Values=$VPC" "Name=instance-state-name,Values=running,pending" \
		--query 'Reservations[0].Instances[0].InstanceId' --output text 2>/dev/null || true)"
	if [[ -n "$iid" && "$iid" != "None" ]]; then
		aws ec2 create-tags --resources "$iid" \
			--tags \
			"Key=Lab,Value=${lab}" \
			"Key=Name,Value=${name}" \
			"Key=awsbox:same-host,Value=${HOST_ID}" \
			"Key=awsbox:eni,Value=${ENI_ID}" \
			>/dev/null 2>&1 || true
		echo "  ec2 $iid $name (reused+tagged)" >&2
		printf '%s\n' "$iid"
	fi
}

CLIENT="$(ensure_instance "${NAME_PREFIX}-client" "trace-path-hairpin")"
PEER="$(ensure_instance "${NLB_PREFIX}-peer" "nlb-preserve-client-ip")"

# --- ALB same-host hairpin ---
ALB_ARN="$(aws elbv2 describe-load-balancers \
	--names "${NAME_PREFIX}-alb" \
	--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
if [[ -z "$ALB_ARN" || "$ALB_ARN" == "None" ]]; then
	ALB_ARN="$(aws elbv2 create-load-balancer \
		--name "${NAME_PREFIX}-alb" \
		--type application \
		--scheme internal \
		--subnets "$SUB" \
		${SG:+--security-groups "$SG"} \
		--tags "Key=Name,Value=${NAME_PREFIX}-alb" "Key=Lab,Value=trace-path-hairpin" \
		--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$ALB_ARN" && "$ALB_ARN" != "None" ]]; then
	aws elbv2 add-tags --resource-arns "$ALB_ARN" \
		--tags Key=Lab,Value=trace-path-hairpin Key=Name,Value="${NAME_PREFIX}-alb" \
		>/dev/null 2>&1 || true
	echo "  alb $ALB_ARN"
fi

ALB_TG="$(aws elbv2 describe-target-groups \
	--names "${NAME_PREFIX}-tg" \
	--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
if [[ -z "$ALB_TG" || "$ALB_TG" == "None" ]]; then
	ALB_TG="$(aws elbv2 create-target-group \
		--name "${NAME_PREFIX}-tg" \
		--protocol HTTP --port 80 --vpc-id "$VPC" --target-type instance \
		--tags "Key=Lab,Value=trace-path-hairpin" \
		--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$ALB_ARN" && "$ALB_ARN" != "None" && -n "$ALB_TG" && "$ALB_TG" != "None" ]]; then
	LISTENER="$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" \
		--query 'Listeners[0].ListenerArn' --output text 2>/dev/null || true)"
	if [[ -z "$LISTENER" || "$LISTENER" == "None" ]]; then
		aws elbv2 create-listener --load-balancer-arn "$ALB_ARN" \
			--protocol HTTP --port 80 \
			--default-actions "Type=forward,TargetGroupArn=${ALB_TG}" \
			>/dev/null 2>&1 || true
	fi
	if [[ -n "$CLIENT" && "$CLIENT" != "None" ]]; then
		aws elbv2 register-targets --target-group-arn "$ALB_TG" \
			--targets "Id=${CLIENT},Port=80" >/dev/null 2>&1 || true
		echo "  alb tg registers $CLIENT (same-host hairpin)"
	fi
fi

# --- NLB preserve_client_ip loopback ---
NLB_ARN="$(aws elbv2 describe-load-balancers \
	--names "${NLB_PREFIX}" \
	--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
if [[ -z "$NLB_ARN" || "$NLB_ARN" == "None" ]]; then
	NLB_ARN="$(aws elbv2 create-load-balancer \
		--name "${NLB_PREFIX}" \
		--type network \
		--scheme internal \
		--subnets "$SUB" \
		--tags "Key=Name,Value=${NLB_PREFIX}" "Key=Lab,Value=nlb-preserve-client-ip" \
		--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$NLB_ARN" && "$NLB_ARN" != "None" ]]; then
	aws elbv2 add-tags --resource-arns "$NLB_ARN" \
		--tags Key=Lab,Value=nlb-preserve-client-ip Key=Name,Value="${NLB_PREFIX}" \
		>/dev/null 2>&1 || true
	echo "  nlb $NLB_ARN"
fi

NLB_TG="$(aws elbv2 describe-target-groups \
	--names "${NLB_PREFIX}-tg" \
	--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
if [[ -z "$NLB_TG" || "$NLB_TG" == "None" ]]; then
	NLB_TG="$(aws elbv2 create-target-group \
		--name "${NLB_PREFIX}-tg" \
		--protocol TCP --port 80 --vpc-id "$VPC" --target-type instance \
		--tags "Key=Lab,Value=nlb-preserve-client-ip" \
		--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$NLB_TG" && "$NLB_TG" != "None" ]]; then
	# Best-effort: LocalEmu may ignore unknown attributes.
	aws elbv2 modify-target-group-attributes \
		--target-group-arn "$NLB_TG" \
		--attributes Key=preserve_client_ip.enabled,Value=true \
		>/dev/null 2>&1 || true
fi
if [[ -n "$NLB_ARN" && "$NLB_ARN" != "None" && -n "$NLB_TG" && "$NLB_TG" != "None" ]]; then
	NLB_LISTENER="$(aws elbv2 describe-listeners --load-balancer-arn "$NLB_ARN" \
		--query 'Listeners[0].ListenerArn' --output text 2>/dev/null || true)"
	if [[ -z "$NLB_LISTENER" || "$NLB_LISTENER" == "None" ]]; then
		aws elbv2 create-listener --load-balancer-arn "$NLB_ARN" \
			--protocol TCP --port 80 \
			--default-actions "Type=forward,TargetGroupArn=${NLB_TG}" \
			>/dev/null 2>&1 || true
	fi
	TARGET="${PEER:-$CLIENT}"
	if [[ -n "$TARGET" && "$TARGET" != "None" ]]; then
		aws elbv2 register-targets --target-group-arn "$NLB_TG" \
			--targets "Id=${TARGET},Port=80" >/dev/null 2>&1 || true
		echo "  nlb tg registers $TARGET (preserve_client_ip loopback)"
	fi
fi

echo "OK: Trace Path hairpin seed ready (open /architecture-map → Trace Path)"
echo "    ALB badge: BLOCKED: ALB hairpin"
echo "    NLB badge: BLOCKED: NLB preserve_client_ip loopback"
echo "    prove pure: ./bin/architecture-map-trace-path-smoke.sh"
