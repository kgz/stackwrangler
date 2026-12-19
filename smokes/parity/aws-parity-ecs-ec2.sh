#!/usr/bin/env bash
# Dual-target parity: ECS on EC2 — one container instance, one bridge service task (#980, from #302 / #207).
#
# Usage:
#   ./smokes/parity/aws-parity-ecs-ec2.sh                              # local (LocalEmu :4566)
#   ./bin/parity run --id ecs-ec2 --target real --approve-cost         # real AWS (needs approval)
#
# Asserts (both targets):
#   happy: instance with ECS_CLUSTER user-data registers as the cluster's only container
#          instance (ec2InstanceId matches); EC2 bridge service desired 1 → RUNNING task on it
#   sad:   RunTask --launch-type EC2 with a FARGATE-only awsvpc task def → InvalidParameterException
#   teardown: service/cluster/instance/volume/IAM role+profile/SG/IGW/RT/subnet/VPC gone; no EIP
# NOT included: CodeDeploy blue/green on EC2 (needs an LB + 2 target groups + 2 task sets, longer
#   wall time and more teardown-fail surface) — needs higher budget approval; local-only today via
#   smokes/compute/ecs-ec2-smoke.sh.
#
# Real AWS footprint (region AWSBOX_PARITY_REGION, default ap-southeast-2):
#   1 VPC, 1 public subnet, 1 IGW + route table (no NAT: the agent needs egress to ECS/ECR Public),
#   1 SG (no ingress), 1 t3.micro ECS-optimized AL2023 (auto-assigned public IPv4 — not an EIP;
#   30 GiB gp3 root, deleted on terminate), 1 IAM role + instance profile
#   (AmazonEC2ContainerServiceforEC2Role), 1 ECS cluster, 1 service, 1 busybox task (32 MiB).
# Cost (real, ~15–20 min then teardown), ap-southeast-2 list prices:
#   t3.micro ~$0.0132/h (per-second, 60 s min), public IPv4 $0.005/h, gp3 30 GiB ≈ $0.004/h,
#   ECS/IAM $0  →  ≈ $0.01 per run (cap $0.10).
# Residuals after a clean teardown: none billable. ECS service-linked role
#   AWSServiceRoleForECS may be created on first use and is left in place (free).
#   Deregistered task definitions stay INACTIVE (free).
# Worst case if teardown fails: t3.micro + IPv4 + 30 GiB gp3 ≈ $0.55/day until deleted by hand;
#   the leftover check fails loudly with IDs (sweep by tag sw-parity-run=<run id>).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHECK_ID="ecs-ec2"
if [[ -z "${PARITY_TARGET:-}" ]]; then
	[[ $# -gt 0 ]] || set -- --target local
	exec "$ROOT/bin/parity" run --id "$CHECK_ID" "$@"
fi
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
parity_run_id

CIDR="10.234.0.0/16"
SUB_CIDR="10.234.1.0/24"
CLUSTER="$PARITY_RUN_ID"
SVC="${PARITY_RUN_ID}-svc"
FAMILY="${PARITY_RUN_ID}-td"
FAMILY_FG="${PARITY_RUN_ID}-fg"
ROLE="${PARITY_RUN_ID}-ecs-inst"
INSTANCE_TYPE="${STACKWRANGLER_PARITY_ECS_INSTANCE_TYPE:-t3.micro}"
TAGS="[{Key=sw-parity-run,Value=${PARITY_RUN_ID}},{Key=sw-parity-check,Value=${CHECK_ID}}]"
ECS_POLICY="arn:aws:iam::aws:policy/service-role/AmazonEC2ContainerServiceforEC2Role"

VPC="" SUB="" IGW="" RTB="" SG="" IID="" UD=""
ROLE_MADE=0 PROFILE_MADE=0 CLUSTER_MADE=0 SVC_MADE=0
TD="" TD_FG=""
EIP_BEFORE=""

eip_ids() {
	aws ec2 describe-addresses --query 'Addresses[].AllocationId' --output text 2>/dev/null | tr '\t' '\n' | sort
}

teardown() {
	if [[ "$SVC_MADE" == "1" ]]; then
		aws ecs update-service --cluster "$CLUSTER" --service "$SVC" --desired-count 0
		aws ecs delete-service --cluster "$CLUSTER" --service "$SVC" --force
		[[ "$PARITY_TARGET" == "real" ]] && aws ecs wait services-inactive --cluster "$CLUSTER" --services "$SVC"
	fi
	if [[ -n "$IID" ]]; then
		aws ec2 terminate-instances --instance-ids "$IID"
		[[ "$PARITY_TARGET" == "real" ]] && aws ec2 wait instance-terminated --instance-ids "$IID"
	fi
	if [[ "$CLUSTER_MADE" == "1" ]]; then
		local ci
		for ci in $(aws ecs list-container-instances --cluster "$CLUSTER" --query 'containerInstanceArns[]' --output text); do
			aws ecs deregister-container-instance --cluster "$CLUSTER" --container-instance "$ci" --force
		done
		parity_retry 6 10 aws ecs delete-cluster --cluster "$CLUSTER"
	fi
	[[ -n "$TD" ]] && aws ecs deregister-task-definition --task-definition "$TD"
	[[ -n "$TD_FG" ]] && aws ecs deregister-task-definition --task-definition "$TD_FG"
	if [[ "$PROFILE_MADE" == "1" ]]; then
		aws iam remove-role-from-instance-profile --instance-profile-name "$ROLE" --role-name "$ROLE"
		aws iam delete-instance-profile --instance-profile-name "$ROLE"
	fi
	if [[ "$ROLE_MADE" == "1" ]]; then
		aws iam detach-role-policy --role-name "$ROLE" --policy-arn "$ECS_POLICY"
		aws iam delete-role --role-name "$ROLE"
	fi
	[[ -n "$SG" ]] && parity_retry 12 10 aws ec2 delete-security-group --group-id "$SG"
	if [[ -n "$IGW" ]]; then
		aws ec2 detach-internet-gateway --internet-gateway-id "$IGW" --vpc-id "$VPC"
		aws ec2 delete-internet-gateway --internet-gateway-id "$IGW"
	fi
	[[ -n "$SUB" ]] && parity_retry 18 10 aws ec2 delete-subnet --subnet-id "$SUB"
	[[ -n "$RTB" ]] && aws ec2 delete-route-table --route-table-id "$RTB"
	[[ -n "$VPC" ]] && parity_retry 18 10 aws ec2 delete-vpc --vpc-id "$VPC"
	[[ -n "$UD" ]] && rm -f "$UD"
	return 0
}

leftovers() {
	local bad=0 out
	out="$(aws ec2 describe-instances --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		"Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down" \
		--query 'Reservations[].Instances[].InstanceId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER instance: ${out}" >&2; bad=1; }
	out="$(aws ec2 describe-volumes --filters "Name=tag:sw-parity-run,Values=${PARITY_RUN_ID}" \
		--query 'Volumes[].VolumeId' --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER EBS volume: ${out}" >&2; bad=1; }
	out="$(aws ecs describe-clusters --clusters "$CLUSTER" \
		--query "clusters[?status=='ACTIVE'].clusterArn" --output text 2>/dev/null || true)"
	[[ -z "$out" || "$out" == "None" ]] || { echo "LEFTOVER ECS cluster: ${out}" >&2; bad=1; }
	if aws iam get-instance-profile --instance-profile-name "$ROLE" >/dev/null 2>&1; then
		echo "LEFTOVER instance profile: ${ROLE}" >&2
		bad=1
	fi
	if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
		echo "LEFTOVER IAM role: ${ROLE}" >&2
		bad=1
	fi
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
	AMI="$(aws ssm get-parameter --name /aws/service/ecs/optimized-ami/amazon-linux-2023/recommended/image_id \
		--query Parameter.Value --output text)"
	IMAGE="public.ecr.aws/docker/library/busybox:stable"
	AZ="$(aws ec2 describe-availability-zones --query 'AvailabilityZones[?State==`available`].ZoneName | [0]' --output text)"
else
	AMI="ami-localemu-ecs"
	IMAGE="busybox:stable"
	AZ="${PARITY_REGION}a"
fi
echo "==> run=${PARITY_RUN_ID} ami=${AMI} type=${INSTANCE_TYPE}"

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
SG="$(aws ec2 create-security-group --group-name "${PARITY_RUN_ID}-ci" --description "sw parity ecs-ec2 (no ingress)" \
	--vpc-id "$VPC" --tag-specifications "ResourceType=security-group,Tags=${TAGS}" --query GroupId --output text)"

echo "==> IAM instance role + profile"
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam create-role --role-name "$ROLE" --assume-role-policy-document "$TRUST" \
	--tags "Key=sw-parity-run,Value=${PARITY_RUN_ID}" >/dev/null
ROLE_MADE=1
aws iam attach-role-policy --role-name "$ROLE" --policy-arn "$ECS_POLICY"
aws iam create-instance-profile --instance-profile-name "$ROLE" >/dev/null
PROFILE_MADE=1
aws iam add-role-to-instance-profile --instance-profile-name "$ROLE" --role-name "$ROLE"
parity_wait_iam 15

aws ecs create-cluster --cluster-name "$CLUSTER" --tags "key=sw-parity-run,value=${PARITY_RUN_ID}" >/dev/null
CLUSTER_MADE=1

UD="$(mktemp)"
printf '#!/bin/bash\necho ECS_CLUSTER=%s >> /etc/ecs/ecs.config\n' "$CLUSTER" >"$UD"

echo "==> container instance"
RUN_ARGS=(ec2 run-instances --image-id "$AMI" --instance-type "$INSTANCE_TYPE" --count 1
	--subnet-id "$SUB" --security-group-ids "$SG"
	--iam-instance-profile "Name=${ROLE}" --user-data "file://${UD}"
	--tag-specifications "ResourceType=instance,Tags=${TAGS}" "ResourceType=volume,Tags=${TAGS}"
	--query 'Instances[0].InstanceId' --output text)
[[ "$PARITY_TARGET" == "real" ]] && RUN_ARGS+=(--associate-public-ip-address)
# A fresh instance profile can be "invalid" for a few seconds on real.
for _ in $(seq 1 6); do
	IID="$(aws "${RUN_ARGS[@]}" 2>/dev/null || true)"
	[[ -n "$IID" && "$IID" != "None" ]] && break
	IID=""
	sleep 10
done
[[ -n "$IID" ]] || parity_die "RunInstances failed (instance profile ${ROLE})"
echo "instance ${IID}"

CDEF="$(IMAGE="$IMAGE" python3 -c '
import json, os
print(json.dumps([{"name": "app", "image": os.environ["IMAGE"], "essential": True,
                   "memory": 32, "command": ["sleep", "900"]}]))
')"
TD="$(aws ecs register-task-definition --family "$FAMILY" --network-mode bridge \
	--requires-compatibilities EC2 --container-definitions "$CDEF" \
	--query taskDefinition.taskDefinitionArn --output text)"
aws ecs create-service --cluster "$CLUSTER" --service-name "$SVC" --task-definition "$TD" \
	--desired-count 1 --launch-type EC2 >/dev/null
SVC_MADE=1

echo "==> wait: container instance registered + task RUNNING"
CI_ARN="" CI_EC2="" CI_N="" TASK="" RUNNING=""
for i in $(seq 1 60); do
	CI_N="$(aws ecs list-container-instances --cluster "$CLUSTER" --query 'length(containerInstanceArns)' --output text)"
	if [[ "$CI_N" == "1" && -z "$CI_ARN" ]]; then
		CI_ARN="$(aws ecs list-container-instances --cluster "$CLUSTER" --query 'containerInstanceArns[0]' --output text)"
		CI_EC2="$(aws ecs describe-container-instances --cluster "$CLUSTER" --container-instances "$CI_ARN" \
			--query 'containerInstances[0].ec2InstanceId' --output text)"
	fi
	RUNNING="$(aws ecs describe-services --cluster "$CLUSTER" --services "$SVC" --query 'services[0].runningCount' --output text)"
	echo "try=${i} container_instances=${CI_N} running=${RUNNING}"
	[[ -n "$CI_ARN" && "$RUNNING" == "1" ]] && break
	sleep 10
done
[[ "$CI_N" == "1" ]] || parity_die "want 1 container instance, got ${CI_N}"
[[ "$CI_EC2" == "$IID" ]] || parity_die "container instance ec2InstanceId=${CI_EC2}, launched ${IID}"
parity_pass "container instance ${CI_ARN##*/} is ${IID}"
[[ "$RUNNING" == "1" ]] || parity_die "service runningCount=${RUNNING}"

TASK="$(aws ecs list-tasks --cluster "$CLUSTER" --service-name "$SVC" --desired-status RUNNING \
	--query 'taskArns[0]' --output text)"
[[ -n "$TASK" && "$TASK" != "None" ]] || parity_die "no RUNNING task for ${SVC}"
read -r T_LT T_CI T_ST < <(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$TASK" \
	--query 'tasks[0].[launchType,containerInstanceArn,lastStatus]' --output text)
[[ "$T_LT" == "EC2" ]] || parity_die "task launchType=${T_LT}"
[[ "$T_CI" == "$CI_ARN" ]] || parity_die "task on ${T_CI}, want ${CI_ARN}"
[[ "$T_ST" == "RUNNING" ]] || parity_die "task lastStatus=${T_ST}"
parity_pass "EC2 service task RUNNING on the container instance"

echo "==> sad: FARGATE-only task def with --launch-type EC2"
TD_FG="$(aws ecs register-task-definition --family "$FAMILY_FG" --network-mode awsvpc \
	--requires-compatibilities FARGATE --cpu 256 --memory 512 --container-definitions "$CDEF" \
	--query taskDefinition.taskDefinitionArn --output text)"
set +e
OUT="$(aws ecs run-task --cluster "$CLUSTER" --task-definition "$TD_FG" --launch-type EC2 \
	--network-configuration "awsvpcConfiguration={subnets=[${SUB}],securityGroups=[${SG}]}" 2>&1)"
RC=$?
set -e
[[ "$RC" -ne 0 ]] || parity_die "RunTask EC2 with FARGATE-only task def succeeded: ${OUT}"
[[ "$OUT" == *InvalidParameterException* ]] || parity_die "want InvalidParameterException, got: ${OUT}"
parity_pass "FARGATE-only task def rejected for launch-type EC2"

parity_finish
