#!/usr/bin/env bash
# #282: awsvpc SG chains on images without iptables (no package-mirror egress).
# Private subnet, assignPublicIp=DISABLED, no 0.0.0.0/0 route — apk cannot
# install iptables. Chains must land via localemu/awsbox-rt netns sidecar.
# Happy: SG A client reaches nginx target; sad: SG B timed out (SG_IN DROP).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
TS="$(date +%s)"
KEEP="${AWSBOX_SG_NIPT_KEEP:-0}"
PORT=80
CLUSTER="awsbox-sg-nipt-${TS}"
FAMILY_T="awsbox-sg-nipt-t-${TS}"
FAMILY_C="awsbox-sg-nipt-c-${TS}"
VPC="" SUB="" SG_T="" SG_A="" SG_B=""
TASK_T="" TASK_A="" TASK_B=""

export AWS_ACCESS_KEY_ID="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
export AWS_SECRET_ACCESS_KEY="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
export AWS_DEFAULT_REGION="$REGION"
unset AWS_PROFILE AWS_SESSION_TOKEN || true

aws() {
	command aws --endpoint-url "$EP" --region "$REGION" "$@"
}

ok() { echo "ok  $*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	for t in "$TASK_A" "$TASK_B" "$TASK_T"; do
		[[ -n "$t" ]] && aws ecs stop-task --cluster "$CLUSTER" --task "$t" >/dev/null 2>&1 || true
	done
	sleep 1
	aws ecs delete-cluster --cluster "$CLUSTER" >/dev/null 2>&1 || true
	[[ -n "$SG_T" ]] && aws ec2 delete-security-group --group-id "$SG_T" >/dev/null 2>&1 || true
	[[ -n "$SG_A" ]] && aws ec2 delete-security-group --group-id "$SG_A" >/dev/null 2>&1 || true
	[[ -n "$SG_B" ]] && aws ec2 delete-security-group --group-id "$SG_B" >/dev/null 2>&1 || true
	[[ -n "$SUB" ]] && aws ec2 delete-subnet --subnet-id "$SUB" >/dev/null 2>&1 || true
	[[ -n "$VPC" ]] && aws ec2 delete-vpc --vpc-id "$VPC" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Prove the images used here lack iptables (else this smoke is a false positive).
for img in nginx:alpine python:3.12-alpine; do
	docker pull -q "$img" >/dev/null
	docker run --rm --entrypoint sh "$img" -c 'command -v iptables' >/dev/null 2>&1 \
		&& fail "$img unexpectedly has iptables"
done
ok "nginx:alpine and python:3.12-alpine lack iptables"

OCT=$((100 + RANDOM % 100))
VPC="$(aws ec2 create-vpc --cidr-block "10.${OCT}.0.0/16" --query Vpc.VpcId --output text)"
SUB="$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block "10.${OCT}.1.0/24" --query Subnet.SubnetId --output text)"
DEFAULTS="$(aws ec2 describe-route-tables --filters "Name=vpc-id,Values=$VPC" \
	--query 'length(RouteTables[].Routes[?DestinationCidrBlock==`0.0.0.0/0`][])' --output text)"
[[ "$DEFAULTS" == "0" ]] || fail "VPC route table has ${DEFAULTS} default route(s)"
ok "VPC ${VPC} has no default route (no package-mirror egress)"

SG_T="$(aws ec2 create-security-group --group-name "awsbox-sg-nipt-t-${TS}" \
	--description target --vpc-id "$VPC" --query GroupId --output text)"
SG_A="$(aws ec2 create-security-group --group-name "awsbox-sg-nipt-a-${TS}" \
	--description allow --vpc-id "$VPC" --query GroupId --output text)"
SG_B="$(aws ec2 create-security-group --group-name "awsbox-sg-nipt-b-${TS}" \
	--description deny --vpc-id "$VPC" --query GroupId --output text)"
aws ec2 authorize-security-group-ingress --group-id "$SG_T" \
	--protocol tcp --port "$PORT" --source-group "$SG_A" >/dev/null

aws ecs create-cluster --cluster-name "$CLUSTER" >/dev/null
aws ecs register-task-definition \
	--family "$FAMILY_T" --network-mode awsvpc \
	--requires-compatibilities FARGATE --cpu 256 --memory 512 \
	--container-definitions '[{"name":"web","image":"nginx:alpine","essential":true,"memory":128,"portMappings":[{"containerPort":80}]}]' \
	>/dev/null
aws ecs register-task-definition \
	--family "$FAMILY_C" --network-mode awsvpc \
	--requires-compatibilities FARGATE --cpu 256 --memory 512 \
	--container-definitions '[{"name":"c","image":"python:3.12-alpine","essential":true,"command":["sleep","3600"],"memory":128}]' \
	>/dev/null

run_task() {
	local family="$1" sg="$2"
	aws ecs run-task --cluster "$CLUSTER" --task-definition "$family" --launch-type FARGATE \
		--network-configuration "awsvpcConfiguration={subnets=[${SUB}],securityGroups=[${sg}],assignPublicIp=DISABLED}" \
		--query 'tasks[0].taskArn' --output text
}

ecs_name() {
	local arn="$1" name=""
	for _ in $(seq 1 40); do
		name="$(docker ps --filter "label=localemu.task-arn=${arn}" --format '{{.Names}}' | head -1 || true)"
		if [[ -n "$name" ]] && docker exec "$name" true >/dev/null 2>&1; then
			echo "$name"
			return 0
		fi
		sleep 2
	done
	fail "ECS task ${arn} container not usable"
}

sg_chains() {
	local name="$1"
	docker run --rm --privileged --network "container:${name}" localemu/awsbox-rt:latest \
		sh -c 'iptables -S SG_IN; echo ---; iptables -S SG_OUT' 2>/dev/null || true
}

expect_chains() {
	local name="$1" label="$2" rules
	rules=""
	for _ in $(seq 1 30); do
		rules="$(sg_chains "$name")"
		if echo "$rules" | grep -q -- '-A SG_IN -j DROP' \
			&& echo "$rules" | grep -q -- '-A SG_OUT -j DROP'; then
			ok "$label has SG_IN/SG_OUT via netns sidecar"
			return 0
		fi
		sleep 1
	done
	fail "$label missing SG chains via sidecar: ${rules:0:400}"
}

tcp_result() {
	local name="$1" ip="$2" port="$3"
	docker exec "$name" python3 -c '
import socket, sys
ip, port = sys.argv[1], int(sys.argv[2])
s = socket.socket()
s.settimeout(3)
try:
    s.connect((ip, port))
except ConnectionRefusedError:
    print("open")
except socket.timeout:
    print("closed")
except OSError as exc:
    if getattr(exc, "errno", None) == 111:
        print("open")
    else:
        print("closed")
else:
    print("open")
' "$ip" "$port" || echo error
}

TASK_T="$(run_task "$FAMILY_T" "$SG_T")"
TASK_A="$(run_task "$FAMILY_C" "$SG_A")"
TASK_B="$(run_task "$FAMILY_C" "$SG_B")"
CTR_T="$(ecs_name "$TASK_T")"
CTR_A="$(ecs_name "$TASK_A")"
CTR_B="$(ecs_name "$TASK_B")"

# No docker0 / no default route to the internet inside the task netns.
NETS="$(docker inspect "$CTR_T" --format '{{range $k, $_ := .NetworkSettings.Networks}}{{$k}} {{end}}' 2>/dev/null || true)"
echo "$NETS" | grep -qw bridge && fail "target still on default docker bridge: ${NETS}"
ok "target not on default docker bridge (nets=${NETS% })"

ROUTES="$(docker run --rm --privileged --network "container:${CTR_T}" localemu/awsbox-rt:latest \
	ip route 2>/dev/null || true)"
echo "$ROUTES" | grep -qE '^default ' && fail "target has default route (egress?): ${ROUTES//$'\n'/; }"
ok "target netns has no default route"

# Image itself cannot run iptables; sidecar must.
docker exec "$CTR_T" sh -c 'command -v iptables' >/dev/null 2>&1 \
	&& fail "nginx target unexpectedly gained iptables"
expect_chains "$CTR_T" "nginx:alpine target"
expect_chains "$CTR_A" "python client A"
expect_chains "$CTR_B" "python client B"

IP_T="$(docker inspect "$CTR_T" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')"
[[ -n "$IP_T" ]] || fail "no VPC IP on target"

# Wait for nginx to accept locally before cross-SG probes.
for _ in $(seq 1 30); do
	if docker exec "$CTR_T" wget -qO- --timeout=2 "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
		break
	fi
	sleep 1
done

got="$(tcp_result "$CTR_A" "$IP_T" "$PORT")"
[[ "$got" == "open" ]] || fail "SG A client expected open to target, got ${got}"
ok "SG A client reaches nginx target"

got="$(tcp_result "$CTR_B" "$IP_T" "$PORT")"
[[ "$got" == "closed" ]] || fail "SG B client expected closed (SG DROP), got ${got}"
ok "SG B client refused by target SG_IN"

# Still no mirror egress from a no-iptables client (apk would fail the same way).
OUT="$(docker exec "$CTR_A" wget -qO- -T3 http://1.1.1.1/ 2>&1 || true)"
echo "$OUT" | grep -qiE 'index|cloudflare|<!DOCTYPE' \
	&& fail "client reached the public internet unexpectedly: ${OUT:0:120}"
ok "no public egress from private awsvpc client (apk install impossible)"

echo "OK: #282 awsvpc SG via sidecar without iptables / without internet egress"
