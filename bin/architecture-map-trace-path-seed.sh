#!/usr/bin/env bash
# Trace Path reachability lab seed (#921 / #922 / #923 / #924).
# Creates / tags ALB same-host hairpin + NLB preserve_client_ip loopback
# + ALB/target SG mismatch + cross-zone empty AZ
# + fake-public subnet / private NAT blackhole labs so Trace Path can
# stamp blocked hop badges / passive findings.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/bin/stackwrangler-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT}"
REGION="${STACKWRANGLER_REGION}"
NAME_PREFIX="${AWSBOX_TRACE_HAIRPIN_PREFIX:-sw-trace-hairpin}"
NLB_PREFIX="${AWSBOX_TRACE_NLB_PREFIX:-sw-trace-nlb}"
SG_PREFIX="${AWSBOX_TRACE_SG_PREFIX:-sw-trace-sg}"
CZ_PREFIX="${AWSBOX_TRACE_CZ_PREFIX:-sw-trace-cz}"
FAKE_PREFIX="${AWSBOX_TRACE_FAKE_PUBLIC_PREFIX:-sw-trace-fake-public}"
NAT_BH_PREFIX="${AWSBOX_TRACE_NAT_BH_PREFIX:-sw-trace-nat-bh}"
HOST_ID="${AWSBOX_TRACE_HAIRPIN_HOST:-host-hairpin-lab}"
ENI_ID="${AWSBOX_TRACE_HAIRPIN_ENI:-eni-hairpin-lab}"

export AWS_ACCESS_KEY_ID="$STACKWRANGLER_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$STACKWRANGLER_SECRET_KEY"
export AWS_DEFAULT_REGION="$REGION"
export AWS_EC2_METADATA_DISABLED=true

echo "==> Trace Path seed (#922 hairpin + #923 SG/cross-zone + #924 fake-public/NAT)"
echo "    endpoint=$EP alb=$NAME_PREFIX nlb=$NLB_PREFIX sg=$SG_PREFIX cz=$CZ_PREFIX fake=$FAKE_PREFIX natbh=$NAT_BH_PREFIX"

if ! curl -sf --max-time 2 "$EP/_localstack/health" >/dev/null 2>&1 \
	&& ! curl -sf --max-time 2 "$EP" >/dev/null 2>&1; then
	echo "LocalEmu not reachable at $EP — fixture-only mode"
	echo "Pure hop walk: ./bin/architecture-map-trace-path-smoke.sh"
	echo "Fixtures: hairpinLabFixture() / nlbPreserveClientIpFixture() / sgMismatchFixture() / crossZoneBlackholeFixture()"
	echo "          fakePublicSubnetFixture() / natBlackholeFixture()"
	echo "testdata: testdata/architecture-map/trace-path-hairpin.fixture.json"
	echo "          testdata/architecture-map/trace-path-sg-crosszone.fixture.json"
	echo "          testdata/architecture-map/trace-path-fake-public-nat.fixture.json"
	echo "Drawer: BLOCKED: target SG does not allow LB SG"
	echo "        BLOCKED: cross-zone off · empty AZ blackhole"
	echo "        BLOCKED: fake-public subnet"
	echo "        BLOCKED: private egress NAT blackhole"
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

# --- ALB / target SG mismatch (#923) ---
SG_ALB_SG="$(aws ec2 describe-security-groups \
	--filters "Name=vpc-id,Values=$VPC" "Name=group-name,Values=${SG_PREFIX}-alb-sg" \
	--query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
if [[ -z "$SG_ALB_SG" || "$SG_ALB_SG" == "None" ]]; then
	SG_ALB_SG="$(aws ec2 create-security-group --group-name "${SG_PREFIX}-alb-sg" \
		--description "Trace Path SG mismatch ALB" --vpc-id "$VPC" \
		--query GroupId --output text 2>/dev/null || true)"
fi
SG_TARGET_SG="$(aws ec2 describe-security-groups \
	--filters "Name=vpc-id,Values=$VPC" "Name=group-name,Values=${SG_PREFIX}-target-sg" \
	--query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
if [[ -z "$SG_TARGET_SG" || "$SG_TARGET_SG" == "None" ]]; then
	SG_TARGET_SG="$(aws ec2 create-security-group --group-name "${SG_PREFIX}-target-sg" \
		--description "Trace Path SG mismatch target (stale / open only)" --vpc-id "$VPC" \
		--query GroupId --output text 2>/dev/null || true)"
	if [[ -n "$SG_TARGET_SG" && "$SG_TARGET_SG" != "None" ]]; then
		# Intentionally NOT authorizing the ALB SG — only open CIDR (sad path).
		aws ec2 authorize-security-group-ingress --group-id "$SG_TARGET_SG" \
			--protocol tcp --port 80 --cidr 0.0.0.0/0 >/dev/null 2>&1 || true
	fi
fi

SG_TARGET="$(ensure_instance "${SG_PREFIX}-target" "trace-path-sg-mismatch" || true)"
if [[ -n "$SG_TARGET" && "$SG_TARGET" != "None" ]]; then
	aws ec2 create-tags --resources "$SG_TARGET" \
		--tags \
		"Key=Lab,Value=trace-path-sg-mismatch" \
		"Key=Name,Value=${SG_PREFIX}-target" \
		"Key=awsbox:sg-ingress,Value=0.0.0.0/0,sg-stale-9" \
		>/dev/null 2>&1 || true
fi

SG_ALB_ARN="$(aws elbv2 describe-load-balancers \
	--names "${SG_PREFIX}-alb" \
	--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
if [[ -z "$SG_ALB_ARN" || "$SG_ALB_ARN" == "None" ]]; then
	SG_ALB_ARN="$(aws elbv2 create-load-balancer \
		--name "${SG_PREFIX}-alb" \
		--type application \
		--scheme internal \
		--subnets "$SUB" \
		${SG_ALB_SG:+--security-groups "$SG_ALB_SG"} \
		--tags "Key=Name,Value=${SG_PREFIX}-alb" "Key=Lab,Value=trace-path-sg-mismatch" \
		--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$SG_ALB_ARN" && "$SG_ALB_ARN" != "None" ]]; then
	aws elbv2 add-tags --resource-arns "$SG_ALB_ARN" \
		--tags Key=Lab,Value=trace-path-sg-mismatch Key=Name,Value="${SG_PREFIX}-alb" \
		>/dev/null 2>&1 || true
	echo "  sg-mismatch alb $SG_ALB_ARN"
fi
SG_TG="$(aws elbv2 describe-target-groups \
	--names "${SG_PREFIX}-tg" \
	--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
if [[ -z "$SG_TG" || "$SG_TG" == "None" ]]; then
	SG_TG="$(aws elbv2 create-target-group \
		--name "${SG_PREFIX}-tg" \
		--protocol HTTP --port 80 --vpc-id "$VPC" --target-type instance \
		--tags "Key=Lab,Value=trace-path-sg-mismatch" \
		--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$SG_ALB_ARN" && "$SG_ALB_ARN" != "None" && -n "$SG_TG" && "$SG_TG" != "None" ]]; then
	SG_LISTENER="$(aws elbv2 describe-listeners --load-balancer-arn "$SG_ALB_ARN" \
		--query 'Listeners[0].ListenerArn' --output text 2>/dev/null || true)"
	if [[ -z "$SG_LISTENER" || "$SG_LISTENER" == "None" ]]; then
		aws elbv2 create-listener --load-balancer-arn "$SG_ALB_ARN" \
			--protocol HTTP --port 80 \
			--default-actions "Type=forward,TargetGroupArn=${SG_TG}" \
			>/dev/null 2>&1 || true
	fi
	if [[ -n "$SG_TARGET" && "$SG_TARGET" != "None" ]]; then
		aws elbv2 register-targets --target-group-arn "$SG_TG" \
			--targets "Id=${SG_TARGET},Port=80" >/dev/null 2>&1 || true
		echo "  sg-mismatch tg registers $SG_TARGET (ingress lacks ALB SG)"
	fi
fi

# --- Cross-zone empty AZ blackhole (#923) ---
# Prefer a second subnet/AZ when present; otherwise tag meta-only for the pure fixture.
SUB_B="$(aws ec2 describe-subnets \
	--filters "Name=vpc-id,Values=$VPC" \
	--query 'Subnets[1].SubnetId' --output text 2>/dev/null || true)"
CZ_TARGET="$(ensure_instance "${CZ_PREFIX}-target-1a" "trace-path-cross-zone" || true)"
CZ_CLIENT="$(ensure_instance "${CZ_PREFIX}-client-1b" "trace-path-cross-zone" || true)"
if [[ -n "$CZ_TARGET" && "$CZ_TARGET" != "None" ]]; then
	aws ec2 create-tags --resources "$CZ_TARGET" \
		--tags \
		"Key=Lab,Value=trace-path-cross-zone" \
		"Key=Name,Value=${CZ_PREFIX}-target-1a" \
		>/dev/null 2>&1 || true
fi
if [[ -n "$CZ_CLIENT" && "$CZ_CLIENT" != "None" ]]; then
	aws ec2 create-tags --resources "$CZ_CLIENT" \
		--tags \
		"Key=Lab,Value=trace-path-cross-zone" \
		"Key=Name,Value=${CZ_PREFIX}-client-1b" \
		>/dev/null 2>&1 || true
fi

CZ_SUBNETS="$SUB"
if [[ -n "$SUB_B" && "$SUB_B" != "None" && "$SUB_B" != "$SUB" ]]; then
	CZ_SUBNETS="$SUB $SUB_B"
fi
CZ_ALB_ARN="$(aws elbv2 describe-load-balancers \
	--names "${CZ_PREFIX}-alb" \
	--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
if [[ -z "$CZ_ALB_ARN" || "$CZ_ALB_ARN" == "None" ]]; then
	# shellcheck disable=SC2086
	CZ_ALB_ARN="$(aws elbv2 create-load-balancer \
		--name "${CZ_PREFIX}-alb" \
		--type application \
		--scheme internal \
		--subnets $CZ_SUBNETS \
		--tags "Key=Name,Value=${CZ_PREFIX}-alb" "Key=Lab,Value=trace-path-cross-zone" \
		--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$CZ_ALB_ARN" && "$CZ_ALB_ARN" != "None" ]]; then
	aws elbv2 add-tags --resource-arns "$CZ_ALB_ARN" \
		--tags Key=Lab,Value=trace-path-cross-zone Key=Name,Value="${CZ_PREFIX}-alb" \
		>/dev/null 2>&1 || true
	# Best-effort: LocalEmu may ignore unknown attributes.
	aws elbv2 modify-load-balancer-attributes \
		--load-balancer-arn "$CZ_ALB_ARN" \
		--attributes Key=load_balancing.cross_zone.enabled,Value=false \
		>/dev/null 2>&1 || true
	echo "  cross-zone alb $CZ_ALB_ARN (cross_zone.enabled=false)"
fi
CZ_TG="$(aws elbv2 describe-target-groups \
	--names "${CZ_PREFIX}-tg" \
	--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
if [[ -z "$CZ_TG" || "$CZ_TG" == "None" ]]; then
	CZ_TG="$(aws elbv2 create-target-group \
		--name "${CZ_PREFIX}-tg" \
		--protocol HTTP --port 80 --vpc-id "$VPC" --target-type instance \
		--tags "Key=Lab,Value=trace-path-cross-zone" \
		--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
fi
if [[ -n "$CZ_ALB_ARN" && "$CZ_ALB_ARN" != "None" && -n "$CZ_TG" && "$CZ_TG" != "None" ]]; then
	CZ_LISTENER="$(aws elbv2 describe-listeners --load-balancer-arn "$CZ_ALB_ARN" \
		--query 'Listeners[0].ListenerArn' --output text 2>/dev/null || true)"
	if [[ -z "$CZ_LISTENER" || "$CZ_LISTENER" == "None" ]]; then
		aws elbv2 create-listener --load-balancer-arn "$CZ_ALB_ARN" \
			--protocol HTTP --port 80 \
			--default-actions "Type=forward,TargetGroupArn=${CZ_TG}" \
			>/dev/null 2>&1 || true
	fi
	if [[ -n "$CZ_TARGET" && "$CZ_TARGET" != "None" ]]; then
		aws elbv2 register-targets --target-group-arn "$CZ_TG" \
			--targets "Id=${CZ_TARGET},Port=80" >/dev/null 2>&1 || true
		echo "  cross-zone tg registers $CZ_TARGET only (empty AZ blackhole lab)"
	fi
fi

# --- Fake-public subnet + private NAT blackhole (#924) ---
# Named public subnet without IGW route; private subnet without NAT;
# optional NAT parked on a non-public subnet. Tags drive topology meta when
# LocalEmu route APIs are thin.
FAKE_SUB="$(aws ec2 describe-subnets \
	--filters "Name=tag:Name,Values=${FAKE_PREFIX}" \
	--query 'Subnets[0].SubnetId' --output text 2>/dev/null || true)"
if [[ -z "$FAKE_SUB" || "$FAKE_SUB" == "None" ]]; then
	FAKE_SUB="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block 10.92.92.0/24 \
		--tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=${FAKE_PREFIX}},{Key=Lab,Value=trace-path-fake-public},{Key=Tier,Value=public}]" \
		--query 'Subnet.SubnetId' --output text 2>/dev/null || true)"
fi
if [[ -n "$FAKE_SUB" && "$FAKE_SUB" != "None" ]]; then
	aws ec2 create-tags --resources "$FAKE_SUB" \
		--tags \
		"Key=Name,Value=${FAKE_PREFIX}" \
		"Key=Lab,Value=trace-path-fake-public" \
		"Key=Tier,Value=public" \
		>/dev/null 2>&1 || true
	# Map public IP on launch without attaching an IGW route (fake-public).
	aws ec2 modify-subnet-attribute --subnet-id "$FAKE_SUB" \
		--map-public-ip-on-launch >/dev/null 2>&1 || true
	echo "  fake-public subnet $FAKE_SUB (no IGW route)"
fi
FAKE_INST="$(ensure_instance "${FAKE_PREFIX}-web" "trace-path-fake-public" || true)"
if [[ -n "$FAKE_INST" && "$FAKE_INST" != "None" ]]; then
	aws ec2 create-tags --resources "$FAKE_INST" \
		--tags \
		"Key=Lab,Value=trace-path-fake-public" \
		"Key=Name,Value=${FAKE_PREFIX}-web" \
		>/dev/null 2>&1 || true
	echo "  fake-public instance $FAKE_INST (expect no public IP)"
fi

NAT_PRIV_SUB="$(aws ec2 describe-subnets \
	--filters "Name=tag:Name,Values=${NAT_BH_PREFIX}-private" \
	--query 'Subnets[0].SubnetId' --output text 2>/dev/null || true)"
if [[ -z "$NAT_PRIV_SUB" || "$NAT_PRIV_SUB" == "None" ]]; then
	NAT_PRIV_SUB="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block 10.92.93.0/24 \
		--tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=${NAT_BH_PREFIX}-private},{Key=Lab,Value=trace-path-nat-blackhole},{Key=Tier,Value=private}]" \
		--query 'Subnet.SubnetId' --output text 2>/dev/null || true)"
fi
if [[ -n "$NAT_PRIV_SUB" && "$NAT_PRIV_SUB" != "None" ]]; then
	aws ec2 create-tags --resources "$NAT_PRIV_SUB" \
		--tags \
		"Key=Name,Value=${NAT_BH_PREFIX}-private" \
		"Key=Lab,Value=trace-path-nat-blackhole" \
		"Key=Tier,Value=private" \
		>/dev/null 2>&1 || true
	echo "  nat-blackhole private subnet $NAT_PRIV_SUB (no NAT route)"
fi
NAT_HOST_SUB="$(aws ec2 describe-subnets \
	--filters "Name=tag:Name,Values=${NAT_BH_PREFIX}-nat-host" \
	--query 'Subnets[0].SubnetId' --output text 2>/dev/null || true)"
if [[ -z "$NAT_HOST_SUB" || "$NAT_HOST_SUB" == "None" ]]; then
	NAT_HOST_SUB="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block 10.92.94.0/24 \
		--tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=${NAT_BH_PREFIX}-nat-host},{Key=Lab,Value=trace-path-nat-blackhole},{Key=Tier,Value=private}]" \
		--query 'Subnet.SubnetId' --output text 2>/dev/null || true)"
fi
if [[ -n "$NAT_HOST_SUB" && "$NAT_HOST_SUB" != "None" ]]; then
	aws ec2 create-tags --resources "$NAT_HOST_SUB" \
		--tags \
		"Key=Name,Value=${NAT_BH_PREFIX}-nat-host" \
		"Key=Lab,Value=trace-path-nat-blackhole" \
		"Key=Tier,Value=private" \
		>/dev/null 2>&1 || true
	echo "  nat-blackhole NAT host subnet $NAT_HOST_SUB (private RTB)"
fi
NAT_APP="$(ensure_instance "${NAT_BH_PREFIX}-app" "trace-path-nat-blackhole" || true)"
if [[ -n "$NAT_APP" && "$NAT_APP" != "None" ]]; then
	aws ec2 create-tags --resources "$NAT_APP" \
		--tags \
		"Key=Lab,Value=trace-path-nat-blackhole" \
		"Key=Name,Value=${NAT_BH_PREFIX}-app" \
		>/dev/null 2>&1 || true
fi
# Best-effort NAT in the private host subnet (LocalEmu may no-op create-nat-gateway).
NAT_ID="$(aws ec2 describe-nat-gateways \
	--filter "Name=tag:Name,Values=${NAT_BH_PREFIX}-nat" \
	--query 'NatGateways[0].NatGatewayId' --output text 2>/dev/null || true)"
if [[ (-z "$NAT_ID" || "$NAT_ID" == "None") && -n "$NAT_HOST_SUB" && "$NAT_HOST_SUB" != "None" ]]; then
	NAT_ID="$(aws ec2 create-nat-gateway \
		--subnet-id "$NAT_HOST_SUB" \
		--connectivity-type private \
		--tag-specifications "ResourceType=natgateway,Tags=[{Key=Name,Value=${NAT_BH_PREFIX}-nat},{Key=Lab,Value=trace-path-nat-blackhole}]" \
		--query 'NatGateway.NatGatewayId' --output text 2>/dev/null || true)"
fi
if [[ -n "$NAT_ID" && "$NAT_ID" != "None" ]]; then
	aws ec2 create-tags --resources "$NAT_ID" \
		--tags "Key=Lab,Value=trace-path-nat-blackhole" "Key=Name,Value=${NAT_BH_PREFIX}-nat" \
		>/dev/null 2>&1 || true
	echo "  nat-blackhole NAT $NAT_ID (host=$NAT_HOST_SUB)"
fi

echo "OK: Trace Path reachability seed ready (open /architecture-map → Trace Path)"
echo "    ALB badge: BLOCKED: ALB hairpin"
echo "    NLB badge: BLOCKED: NLB preserve_client_ip loopback"
echo "    SG badge:  BLOCKED: target SG does not allow LB SG"
echo "    AZ badge:  BLOCKED: cross-zone off · empty AZ blackhole"
echo "    Fake-pub:  BLOCKED: fake-public subnet"
echo "    NAT hole:  BLOCKED: private egress NAT blackhole"
echo "    prove pure: ./bin/architecture-map-trace-path-smoke.sh"
echo "    fixtures:   testdata/architecture-map/trace-path-sg-crosszone.fixture.json"
echo "                testdata/architecture-map/trace-path-fake-public-nat.fixture.json"
