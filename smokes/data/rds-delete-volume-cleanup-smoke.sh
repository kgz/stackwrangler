#!/usr/bin/env bash
# #844: delete-db-instance / delete-db-cluster remove localemu-rds-*-data volumes
# (test mode and dev). Upstream only removed containers; volumes accumulated.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
KEY="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
SECRET="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
TS="$(date +%s)"
STANDALONE="awsbox-rds-vol-${TS}"
CLUSTER="awsbox-rds-volv-${TS}"
READER="${CLUSTER}-r"
USER="awsbox"
PASS="AwsboxRdsVol1!"
DB="awsbox"
KEEP="${STACKWRANGLER_RDS_KEEP:-${AWSBOX_RDS_KEEP:-0}}"

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
export AWS_MAX_ATTEMPTS=1
export AWS_PAGER=""

aws() {
	command aws --endpoint-url "$EP" --cli-read-timeout 300 --cli-connect-timeout 10 "$@"
}

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

vol_name() {
	echo "localemu-rds-${1}-data"
}

assert_vol_present() {
	local id="$1"
	docker volume inspect "$(vol_name "$id")" >/dev/null 2>&1 \
		|| fail "expected volume $(vol_name "$id") after create"
}

assert_vol_gone() {
	local id="$1"
	local i
	for i in $(seq 1 20); do
		if ! docker volume inspect "$(vol_name "$id")" >/dev/null 2>&1; then
			return 0
		fi
		sleep 0.5
	done
	fail "volume $(vol_name "$id") still present after delete"
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	aws rds delete-db-instance --db-instance-identifier "$READER" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-instance --db-instance-identifier "$STANDALONE" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CLUSTER" --skip-final-snapshot >/dev/null 2>&1 || true
}
trap cleanup EXIT

command -v docker >/dev/null || fail "docker required"
command -v mysql >/dev/null || fail "mysql client required"

wait_mysql() {
	local port="$1"
	local i
	for i in $(seq 1 60); do
		if MYSQL_PWD="$PASS" mysql --protocol=tcp --connect-timeout=3 \
			-h 127.0.0.1 -P "$port" -u "$USER" "$DB" -N -e 'SELECT 1' >/dev/null 2>&1; then
			return 0
		fi
		sleep 2
	done
	fail "mysql not ready on 127.0.0.1:${port}"
}

echo "standalone mysql ${STANDALONE}"
aws rds create-db-instance \
	--db-instance-identifier "$STANDALONE" \
	--db-instance-class db.t3.micro \
	--engine mysql \
	--engine-version 8.0 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" >/dev/null

S_PORT=""
for _ in $(seq 1 45); do
	S_PORT="$(aws rds describe-db-instances --db-instance-identifier "$STANDALONE" \
		--query 'DBInstances[0].Endpoint.Port' --output text 2>/dev/null || true)"
	if [[ -n "$S_PORT" && "$S_PORT" != "None" ]]; then
		break
	fi
	sleep 2
done
[[ -n "$S_PORT" && "$S_PORT" != "None" ]] || fail "no standalone endpoint port"
wait_mysql "$S_PORT"
assert_vol_present "$STANDALONE"

aws rds delete-db-instance --db-instance-identifier "$STANDALONE" --skip-final-snapshot >/dev/null
assert_vol_gone "$STANDALONE"
echo "OK: delete-db-instance removed $(vol_name "$STANDALONE")"

echo "aurora-mysql cluster ${CLUSTER}"
aws rds create-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--database-name "$DB" >/dev/null

W_PORT=""
for _ in $(seq 1 45); do
	W_PORT="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query 'DBClusters[0].Port' --output text 2>/dev/null || true)"
	if [[ -n "$W_PORT" && "$W_PORT" != "None" ]]; then
		break
	fi
	sleep 2
done
[[ -n "$W_PORT" && "$W_PORT" != "None" ]] || fail "no cluster endpoint port"
wait_mysql "$W_PORT"
assert_vol_present "$CLUSTER"

aws rds create-db-instance \
	--db-instance-identifier "$READER" \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--db-instance-class db.t3.micro >/dev/null

R_PORT=""
for _ in $(seq 1 45); do
	R_PORT="$(aws rds describe-db-instances --db-instance-identifier "$READER" \
		--query 'DBInstances[0].Endpoint.Port' --output text 2>/dev/null || true)"
	if [[ -n "$R_PORT" && "$R_PORT" != "None" && "$R_PORT" != "$W_PORT" ]]; then
		break
	fi
	sleep 2
done
[[ -n "$R_PORT" && "$R_PORT" != "None" ]] || fail "no reader endpoint port"
assert_vol_present "$READER"

aws rds delete-db-instance --db-instance-identifier "$READER" --skip-final-snapshot >/dev/null
assert_vol_gone "$READER"
echo "OK: delete-db-instance removed reader $(vol_name "$READER")"

aws rds delete-db-cluster --db-cluster-identifier "$CLUSTER" --skip-final-snapshot >/dev/null
assert_vol_gone "$CLUSTER"
echo "OK: delete-db-cluster removed writer $(vol_name "$CLUSTER")"

echo "OK rds-delete-volume-cleanup-smoke"
