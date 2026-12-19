#!/usr/bin/env bash
# Mega-org stress seed for Architecture map (#389 / layout matrix).
# Multiple VPCs × (ALB + border EC2 proxies + ECS + IAM roles + Lambda +
# SNS + SQS + S3). LocalEmu only — never real AWS.
#
# Defaults are already dense. Scale further only with AWSBOX_STRESS_I_MEAN_IT=1.
# Prefer ./bin/architecture-map-seed.sh for the honest platform demo.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/bin/stackwrangler-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT}"
S3EP="${STACKWRANGLER_ENDPOINT}"
REGION="${STACKWRANGLER_REGION}"

# Scale knobs (override via env)
VPCS="${VPCS:-5}"
ECS_SVCS="${ECS_SVCS:-5}"
LAMBDAS="${LAMBDAS:-6}"
ROLES="${ROLES:-4}"
SNS_TOPICS="${SNS_TOPICS:-3}"
SQS_QUEUES="${SQS_QUEUES:-4}"
EDGE_EC2="${EDGE_EC2:-2}"
BUCKETS="${BUCKETS:-3}"
# RDS backends are heavy — off unless asked
STRESS_RDS="${STRESS_RDS:-0}"
DRY_RUN="${DRY_RUN:-0}"

PREFIX="mega-org"
TAG_SCOPE="awsbox:architecture-map"

# Named landing zones when VPCS fits; else bu-NN
BU_NAMES=(edge shared payments identity analytics sandbox retail hr platform data)

export AWS_ACCESS_KEY_ID="$STACKWRANGLER_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$STACKWRANGLER_SECRET_KEY"
export AWS_DEFAULT_REGION="$REGION"

aws() { command aws --endpoint-url "$EP" "$@"; }
aws_s3() { command aws --endpoint-url "$S3EP" "$@"; }

need_int() {
	local name="$1" val="$2"
	if ! [[ "$val" =~ ^[0-9]+$ ]] || [[ "$val" -lt 1 ]]; then
		echo "${name} must be a positive integer (got ${val})" >&2
		exit 1
	fi
}
need_int VPCS "$VPCS"
need_int ECS_SVCS "$ECS_SVCS"
need_int LAMBDAS "$LAMBDAS"
need_int ROLES "$ROLES"

# Rough cost: each VPC ≈ 1 ALB + N ECS + M lambdas + roles + topics + queues + EC2
ROUGH=$((VPCS * (2 + ECS_SVCS + LAMBDAS + ROLES + SNS_TOPICS + SQS_QUEUES + EDGE_EC2 + BUCKETS)))
if [[ "$VPCS" -gt 8 || "$ROUGH" -gt 200 ]] && [[ "${AWSBOX_STRESS_I_MEAN_IT:-0}" != "1" ]]; then
	echo "refusing stress scale VPCS=${VPCS} (~${ROUGH} resources) without AWSBOX_STRESS_I_MEAN_IT=1" >&2
	echo "  example: VPCS=3 ECS_SVCS=3 LAMBDAS=4 ./bin/architecture-map-stress-seed.sh" >&2
	echo "  or:      AWSBOX_STRESS_I_MEAN_IT=1 VPCS=12 ./bin/architecture-map-stress-seed.sh" >&2
	exit 1
fi

bu_name() {
	local i="$1"
	if ((i < ${#BU_NAMES[@]})); then
		printf '%s' "${BU_NAMES[$i]}"
	else
		printf 'bu%02d' "$((i + 1))"
	fi
}

short() {
	# ELB/TG names ≤32 chars
	local s="$1"
	if ((${#s} > 32)); then
		printf '%s' "${s:0:32}"
	else
		printf '%s' "$s"
	fi
}

echo "mega-org architecture stress seed"
echo "  vpcs=${VPCS} ecs/svc=${ECS_SVCS} lambdas=${LAMBDAS} roles=${ROLES}"
echo "  sns=${SNS_TOPICS} sqs=${SQS_QUEUES} edge-ec2=${EDGE_EC2} buckets=${BUCKETS} rds=${STRESS_RDS}"
echo "  ~${ROUGH} tagged resources  endpoint=${EP}"
[[ "$DRY_RUN" == "1" ]] && echo "  DRY_RUN=1 — plan only" && exit 0

ZIP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$ZIP_DIR"; }
trap cleanup EXIT
printf 'def handler(event, context):\n    return {"ok": True, "seed": "mega-org"}\n' >"$ZIP_DIR/lambda_function.py"
(cd "$ZIP_DIR" && zip -q lambda.zip lambda_function.py)
LAMBDA_ZIP="$ZIP_DIR/lambda.zip"

TRUST_ECS_LAMBDA='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":["ecs-tasks.amazonaws.com","lambda.amazonaws.com"]},"Action":"sts:AssumeRole"}]}'

ensure_bucket_localemu() {
	local b="$1"
	if ! aws s3api head-bucket --bucket "$b" >/dev/null 2>&1; then
		aws s3api create-bucket --bucket "$b" >/dev/null
	fi
	aws_s3 s3api create-bucket --bucket "$b" >/dev/null 2>&1 || true
}

ensure_role() {
	local name="$1" tenant="$2"
	if aws iam get-role --role-name "$name" >/dev/null 2>&1; then
		aws iam update-assume-role-policy --role-name "$name" \
			--policy-document "$TRUST_ECS_LAMBDA" >/dev/null 2>&1 || true
		return 0
	fi
	aws iam create-role --role-name "$name" --assume-role-policy-document "$TRUST_ECS_LAMBDA" \
		--tags "Key=${TAG_SCOPE},Value=1" "Key=Name,Value=${name}" \
		"Key=awsbox:tenant,Value=${tenant}" >/dev/null
}

# --- Shared transit / border hub (VPC 0 often "edge") ---
for ((vi = 0; vi < VPCS; vi++)); do
	BU="$(bu_name "$vi")"
	TENANT="bu-${BU}"
	NAME="${PREFIX}-${BU}"
	OCT=$((110 + vi))
	CIDR="10.${OCT}.0.0/16"
	PUB_A_CIDR="10.${OCT}.1.0/24"
	PUB_B_CIDR="10.${OCT}.2.0/24"
	PRIV_A_CIDR="10.${OCT}.11.0/24"
	PRIV_B_CIDR="10.${OCT}.12.0/24"

	echo "── VPC ${NAME} (${CIDR}) tenant=${TENANT}"

	VPC="$(aws ec2 describe-vpcs --filters "Name=tag:Name,Values=${NAME}-vpc" \
		--query 'Vpcs[0].VpcId' --output text 2>/dev/null || true)"
	if [[ -z "$VPC" || "$VPC" == "None" ]]; then
		VPC="$(aws ec2 create-vpc --cidr-block "$CIDR" \
			--tag-specifications "ResourceType=vpc,Tags=[{Key=Name,Value=${NAME}-vpc},{Key=${TAG_SCOPE},Value=1},{Key=awsbox:tenant,Value=${TENANT}},{Key=awsbox:bu,Value=${BU}}]" \
			--query 'Vpc.VpcId' --output text)"
		echo "  vpc $VPC"
	else
		echo "  vpc $VPC (exists)"
	fi

	ensure_subnet() {
		local cidr="$1" az="$2" sname="$3" map_pub="$4"
		local id
		id="$(aws ec2 describe-subnets --filters "Name=vpc-id,Values=${VPC}" "Name=tag:Name,Values=${sname}" \
			--query 'Subnets[0].SubnetId' --output text 2>/dev/null || true)"
		if [[ -z "$id" || "$id" == "None" ]]; then
			id="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block "$cidr" --availability-zone "$az" \
				--tag-specifications "ResourceType=subnet,Tags=[{Key=Name,Value=${sname}},{Key=${TAG_SCOPE},Value=1},{Key=awsbox:tenant,Value=${TENANT}}]" \
				--query 'Subnet.SubnetId' --output text)"
			[[ "$map_pub" == "1" ]] && aws ec2 modify-subnet-attribute --subnet-id "$id" --map-public-ip-on-launch >/dev/null 2>&1 || true
		fi
		printf '%s\n' "$id"
	}

	PUB_A="$(ensure_subnet "$PUB_A_CIDR" "${REGION}a" "${NAME}-public-a" 1)"
	PUB_B="$(ensure_subnet "$PUB_B_CIDR" "${REGION}b" "${NAME}-public-b" 1)"
	PRIV_A="$(ensure_subnet "$PRIV_A_CIDR" "${REGION}a" "${NAME}-app-a" 0)"
	PRIV_B="$(ensure_subnet "$PRIV_B_CIDR" "${REGION}b" "${NAME}-app-b" 0)"

	IGW="$(aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=${VPC}" \
		--query 'InternetGateways[0].InternetGatewayId' --output text 2>/dev/null || true)"
	if [[ -z "$IGW" || "$IGW" == "None" ]]; then
		IGW="$(aws ec2 create-internet-gateway \
			--tag-specifications "ResourceType=internet-gateway,Tags=[{Key=Name,Value=${NAME}-igw},{Key=${TAG_SCOPE},Value=1},{Key=awsbox:tenant,Value=${TENANT}}]" \
			--query 'InternetGateway.InternetGatewayId' --output text)"
		aws ec2 attach-internet-gateway --internet-gateway-id "$IGW" --vpc-id "$VPC" >/dev/null
	fi
	RTB="$(aws ec2 describe-route-tables --filters "Name=vpc-id,Values=${VPC}" "Name=association.main,Values=true" \
		--query 'RouteTables[0].RouteTableId' --output text 2>/dev/null || true)"
	if [[ -n "$RTB" && "$RTB" != "None" ]]; then
		aws ec2 create-route --route-table-id "$RTB" --destination-cidr-block 0.0.0.0/0 \
			--gateway-id "$IGW" >/dev/null 2>&1 || true
	fi

	SG="$(aws ec2 describe-security-groups --filters "Name=vpc-id,Values=${VPC}" "Name=group-name,Values=${NAME}-edge" \
		--query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
	if [[ -z "$SG" || "$SG" == "None" ]]; then
		SG="$(aws ec2 create-security-group --vpc-id "$VPC" --group-name "${NAME}-edge" \
			--description "mega-org border / ALB ${BU}" \
			--tag-specifications "ResourceType=security-group,Tags=[{Key=Name,Value=${NAME}-edge},{Key=${TAG_SCOPE},Value=1},{Key=awsbox:tenant,Value=${TENANT}}]" \
			--query 'GroupId' --output text)"
		aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port 80 \
			--cidr 0.0.0.0/0 >/dev/null 2>&1 || true
		aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port 443 \
			--cidr 0.0.0.0/0 >/dev/null 2>&1 || true
	fi

	# Border proxies (Traefik/nginx stand-ins)
	for ((e = 1; e <= EDGE_EC2; e++)); do
		INAME="${NAME}-proxy-${e}"
		EXISTING="$(aws ec2 describe-instances --filters "Name=tag:Name,Values=${INAME}" "Name=instance-state-name,Values=pending,running,stopped" \
			--query 'Reservations[0].Instances[0].InstanceId' --output text 2>/dev/null || true)"
		if [[ -z "$EXISTING" || "$EXISTING" == "None" ]]; then
			SUB="$PUB_A"
			((e % 2 == 0)) && SUB="$PUB_B"
			aws ec2 run-instances --image-id ami-awsbox-edge --instance-type t3.micro \
				--subnet-id "$SUB" --security-group-ids "$SG" --count 1 \
				--tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=${INAME}},{Key=${TAG_SCOPE},Value=1},{Key=awsbox:tenant,Value=${TENANT}},{Key=awsbox:role,Value=border-proxy}]" \
				>/dev/null 2>&1 || \
			aws ec2 run-instances --image-id ami-localemu --instance-type t3.micro \
				--subnet-id "$SUB" --security-group-ids "$SG" --count 1 \
				--tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=${INAME}},{Key=${TAG_SCOPE},Value=1},{Key=awsbox:tenant,Value=${TENANT}},{Key=awsbox:role,Value=border-proxy}]" \
				>/dev/null || echo "  edge ${INAME} skipped (no AMI)" >&2
			echo "  edge ${INAME}"
		else
			echo "  edge ${INAME} (exists)"
		fi
	done

	ALB_NAME="$(short "${NAME}-alb")"
	ALB_ARN="$(aws elbv2 describe-load-balancers --names "$ALB_NAME" \
		--query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true)"
	if [[ -z "$ALB_ARN" || "$ALB_ARN" == "None" ]]; then
		ALB_ARN="$(aws elbv2 create-load-balancer --name "$ALB_NAME" --type application \
			--scheme internet-facing --subnets "$PUB_A" "$PUB_B" --security-groups "$SG" \
			--tags "Key=Name,Value=${ALB_NAME}" "Key=${TAG_SCOPE},Value=1" "Key=awsbox:tenant,Value=${TENANT}" \
			--query 'LoadBalancers[0].LoadBalancerArn' --output text)"
		echo "  alb $ALB_NAME"
	else
		echo "  alb $ALB_NAME (exists)"
	fi

	TG_NAME="$(short "${NAME}-tg")"
	TG_ARN="$(aws elbv2 describe-target-groups --names "$TG_NAME" \
		--query 'TargetGroups[0].TargetGroupArn' --output text 2>/dev/null || true)"
	if [[ -z "$TG_ARN" || "$TG_ARN" == "None" ]]; then
		TG_ARN="$(aws elbv2 create-target-group --name "$TG_NAME" --protocol HTTP --port 80 \
			--vpc-id "$VPC" --target-type ip \
			--tags "Key=${TAG_SCOPE},Value=1" "Key=awsbox:tenant,Value=${TENANT}" \
			--query 'TargetGroups[0].TargetGroupArn' --output text)"
	fi
	LISTENER="$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" \
		--query 'Listeners[0].ListenerArn' --output text 2>/dev/null || true)"
	if [[ -z "$LISTENER" || "$LISTENER" == "None" ]]; then
		aws elbv2 create-listener --load-balancer-arn "$ALB_ARN" --protocol HTTP --port 80 \
			--default-actions "Type=forward,TargetGroupArn=${TG_ARN}" >/dev/null
	fi

	CLUSTER="${NAME}-ecs"
	if ! aws ecs describe-clusters --clusters "$CLUSTER" \
		--query 'clusters[?status==`ACTIVE`].clusterName' --output text 2>/dev/null | grep "$CLUSTER" >/dev/null; then
		aws ecs create-cluster --cluster-name "$CLUSTER" \
			--tags "key=${TAG_SCOPE},value=1" "key=Name,value=${CLUSTER}" "key=awsbox:tenant,value=${TENANT}" >/dev/null
		echo "  ecs $CLUSTER"
	else
		echo "  ecs $CLUSTER (exists)"
	fi

	# IAM roles + surprise cross-BU Allows
	PRIMARY_ROLE=""
	for ((r = 1; r <= ROLES; r++)); do
		RNAME="${NAME}-task-role-${r}"
		ensure_role "$RNAME" "$TENANT"
		# Broad policy — stress Allow fan-out on the map
		aws iam put-role-policy --role-name "$RNAME" --policy-name "mega-broad-${r}" \
			--policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"Queues\",\"Effect\":\"Allow\",\"Action\":[\"sqs:*\",\"sns:Publish\",\"sns:Subscribe\"],\"Resource\":\"*\"},{\"Sid\":\"Data\",\"Effect\":\"Allow\",\"Action\":[\"s3:*\",\"rds:*\",\"dynamodb:*\"],\"Resource\":\"*\"},{\"Sid\":\"SurpriseStar\",\"Effect\":\"Allow\",\"Action\":\"*\",\"Resource\":\"*\"}]}" \
			>/dev/null
		[[ "$r" -eq 1 ]] && PRIMARY_ROLE="$RNAME"
		echo "  role $RNAME"
	done
	ROLE_ARN="$(aws iam get-role --role-name "$PRIMARY_ROLE" --query 'Role.Arn' --output text)"

	for ((s = 1; s <= ECS_SVCS; s++)); do
		FAMILY="${NAME}-svc-${s}"
		SVC="${NAME}-svc-${s}"
		TD="$(aws ecs register-task-definition \
			--family "$FAMILY" \
			--requires-compatibilities FARGATE \
			--network-mode awsvpc \
			--cpu 256 --memory 512 \
			--task-role-arn "$ROLE_ARN" \
			--container-definitions "[{\"name\":\"app\",\"image\":\"public.ecr.aws/docker/library/nginx:alpine\",\"essential\":true,\"portMappings\":[{\"containerPort\":80,\"protocol\":\"tcp\"}]}]" \
			--query 'taskDefinition.taskDefinitionArn' --output text)"
		if aws ecs describe-services --cluster "$CLUSTER" --services "$SVC" \
			--query 'services[?status==`ACTIVE`].serviceName' --output text 2>/dev/null | grep "$SVC" >/dev/null; then
			echo "  service $SVC (exists)"
		else
			aws ecs create-service --cluster "$CLUSTER" --service-name "$SVC" \
				--task-definition "$TD" --desired-count 1 --launch-type FARGATE \
				--network-configuration "awsvpcConfiguration={subnets=[${PRIV_A},${PRIV_B}],securityGroups=[${SG}],assignPublicIp=DISABLED}" \
				--load-balancers "targetGroupArn=${TG_ARN},containerName=app,containerPort=80" \
				>/dev/null 2>&1 || \
			aws ecs create-service --cluster "$CLUSTER" --service-name "$SVC" \
				--task-definition "$TD" --desired-count 1 --launch-type FARGATE \
				--network-configuration "awsvpcConfiguration={subnets=[${PRIV_A},${PRIV_B}],securityGroups=[${SG}],assignPublicIp=DISABLED}" \
				>/dev/null
			echo "  service $SVC"
		fi
	done

	for ((l = 1; l <= LAMBDAS; l++)); do
		FN="${NAME}-fn-${l}"
		# Rotate roles across lambdas for denser identity edges
		RIDX=$(( (l - 1) % ROLES + 1 ))
		LRN="${NAME}-task-role-${RIDX}"
		LARN="$(aws iam get-role --role-name "$LRN" --query 'Role.Arn' --output text)"
		if aws lambda get-function --function-name "$FN" >/dev/null 2>&1; then
			echo "  lambda $FN (exists)"
		else
			aws lambda create-function --function-name "$FN" --runtime python3.12 \
				--role "$LARN" --handler lambda_function.handler \
				--zip-file "fileb://${LAMBDA_ZIP}" \
				--tags "${TAG_SCOPE}=1,awsbox:tenant=${TENANT}" \
				>/dev/null 2>&1 || echo "  lambda $FN FAILED" >&2
			echo "  lambda $FN"
		fi
	done

	for ((t = 1; t <= SNS_TOPICS; t++)); do
		TOPIC="${NAME}-events-${t}"
		aws sns create-topic --name "$TOPIC" \
			--tags "Key=${TAG_SCOPE},Value=1" "Key=awsbox:tenant,Value=${TENANT}" \
			>/dev/null 2>&1 || true
		echo "  sns $TOPIC"
	done

	for ((q = 1; q <= SQS_QUEUES; q++)); do
		QNAME="${NAME}-q-${q}"
		aws sqs create-queue --queue-name "$QNAME" \
			--tags "${TAG_SCOPE}=1,awsbox:tenant=${TENANT}" \
			>/dev/null 2>&1 || true
		echo "  sqs $QNAME"
	done
	# Orphan DLQ — honesty gap fodder
	aws sqs create-queue --queue-name "${NAME}-dlq-orphan" \
		--tags "${TAG_SCOPE}=1,awsbox:tenant=${TENANT}" >/dev/null 2>&1 || true

	for ((b = 1; b <= BUCKETS; b++)); do
		BKT="${NAME}-bkt-${b}"
		# S3 bucket names: lowercase, no underscores issues — PREFIX already ok
		BKT="${BKT//_/-}"
		ensure_bucket_localemu "$BKT"
		echo "  s3 $BKT"
	done

	if [[ "$STRESS_RDS" == "1" ]]; then
		DB="${NAME}-db"
		if ! aws rds describe-db-instances --db-instance-identifier "$DB" >/dev/null 2>&1; then
			aws rds create-db-instance --db-instance-identifier "$DB" \
				--db-instance-class db.t3.micro --engine postgres \
				--master-username mega --master-user-password megapassword123 \
				--allocated-storage 20 \
				--tags "Key=${TAG_SCOPE},Value=1" "Key=Name,Value=${DB}" "Key=awsbox:tenant,Value=${TENANT}" \
				>/dev/null || echo "  rds $DB FAILED" >&2
			echo "  rds $DB"
		else
			echo "  rds $DB (exists)"
		fi
	fi
done

# Shared org-wide chaos role (reaches every BU) — map should light up Allow fan-out
CHAOS="${PREFIX}-chaos-admin"
ensure_role "$CHAOS" "mega"
aws iam put-role-policy --role-name "$CHAOS" --policy-name chaos-star \
	--policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}' \
	>/dev/null
echo "  chaos role $CHAOS (Action:*)"

echo
echo "mega-org stress seed ready (${VPCS} VPCs)."
echo "  Console → Architecture map  (tenant filter: bu-*)"
echo "  Docs: docs/architecture-map-org.md"
echo "  ×N collapse: identical …-bkt-N / …-q-N / …-proxy-N siblings stack until click (#917)"
echo "  Tip: smaller rerun → VPCS=2 ECS_SVCS=2 LAMBDAS=2 ./bin/architecture-map-stress-seed.sh"
echo "  Fake-public / NAT blackhole labs (#924): ./bin/architecture-map-trace-path-seed.sh"
echo "    (or tag a Name=*public* subnet without IGW route / private subnet without NAT)"
