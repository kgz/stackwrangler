#!/usr/bin/env bash
# Aurora MySQL multi-reader FailoverDBCluster: promote one reader; sibling
# reader SELECT sees post-failover writes from the new writer (#820).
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
CLUSTER="awsbox-amysql-mr-${TS}"
READER1="${CLUSTER}-r1"
READER2="${CLUSTER}-r2"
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

mysql_q() {
	local host="$1" port="$2" user="$3" pass="$4" sql="$5"
	MYSQL_PWD="$pass" mysql --protocol=tcp --get-server-public-key --connect-timeout=5 \
		-h "$host" -P "$port" -u "$user" "$DB" -N -e "$sql"
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	aws rds delete-db-instance --db-instance-identifier "$READER1" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-instance --db-instance-identifier "$READER2" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CLUSTER" --skip-final-snapshot >/dev/null 2>&1 || true
}
trap cleanup EXIT

command -v mysql >/dev/null || {
	echo "FAIL: mysql client required" >&2
	exit 1
}

secret_field() {
	python3 -c 'import json,sys; print(json.loads(sys.argv[1])[sys.argv[2]])' "$1" "$2"
}

wait_sql() {
	local host="$1" port="$2" user="$3" pass="$4"
	local i
	for i in $(seq 1 60); do
		if mysql_q "$host" "$port" "$user" "$pass" 'SELECT 1' >/dev/null 2>&1; then
			return 0
		fi
		sleep 2
	done
	echo "FAIL: mysql not ready on ${host}:${port}" >&2
	return 1
}

wait_reader_port() {
	local id="$1" writer_port="$2"
	local host="" port=""
	local _
	for _ in $(seq 1 45); do
		host="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Address' --output text)"
		port="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Port' --output text)"
		if rds_endpoint_ready "$host" \
			&& [[ "$port" != "None" && -n "$port" && "$port" != "$writer_port" ]]; then
			echo "$port"
			return 0
		fi
		sleep 2
	done
	echo "FAIL: reader ${id} endpoint not ready (host=${host} port=${port})" >&2
	return 1
}

wait_note() {
	local port="$1" user="$2" pass="$3" id="$4" expect="$5"
	local note="" _
	for _ in $(seq 1 45); do
		note="$(mysql_q 127.0.0.1 "$port" "$user" "$pass" \
			"SELECT note FROM awsbox_mr WHERE id = ${id}" 2>/dev/null || true)"
		[[ "$note" == "$expect" ]] && {
			echo "$note"
			return 0
		}
		sleep 2
	done
	echo "FAIL: port ${port} id=${id} expected '${expect}' got '${note}'" >&2
	return 1
}

echo "aurora-mysql multi-reader cluster ${CLUSTER}"
aws rds create-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username awsbox \
	--manage-master-user-password \
	--database-name "$DB" >/dev/null

W_HOST=""
W_PORT=""
W_ARN=""
for _ in $(seq 1 30); do
	W_HOST="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query 'DBClusters[0].Endpoint' --output text)"
	W_PORT="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query 'DBClusters[0].Port' --output text)"
	W_ARN="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query 'DBClusters[0].MasterUserSecret.SecretArn' --output text)"
	if rds_endpoint_ready "$W_HOST" \
		&& [[ "$W_PORT" != "None" && -n "$W_PORT" ]] \
		&& [[ "$W_ARN" == arn:aws:secretsmanager:* ]]; then
		break
	fi
	sleep 2
done
rds_endpoint_ready "$W_HOST" || {
	echo "FAIL: writer endpoint ${W_HOST}:${W_PORT} arn=${W_ARN}" >&2
	exit 1
}
W_JSON="$(aws secretsmanager get-secret-value --secret-id "$W_ARN" --query SecretString --output text)"
W_USER="$(secret_field "$W_JSON" username)"
W_PASS="$(secret_field "$W_JSON" password)"
wait_sql 127.0.0.1 "$W_PORT" "$W_USER" "$W_PASS"

echo "readers ${READER1} ${READER2}"
aws rds create-db-instance \
	--db-instance-identifier "$READER1" \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--db-instance-class db.t3.micro >/dev/null
aws rds create-db-instance \
	--db-instance-identifier "$READER2" \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--db-instance-class db.t3.micro >/dev/null

R1_PORT="$(wait_reader_port "$READER1" "$W_PORT")"
R2_PORT="$(wait_reader_port "$READER2" "$W_PORT")"
[[ "$R1_PORT" != "$R2_PORT" ]] || {
	echo "FAIL: both readers published on ${R1_PORT}" >&2
	exit 1
}

mysql_q 127.0.0.1 "$W_PORT" "$W_USER" "$W_PASS" \
	"CREATE TABLE IF NOT EXISTS awsbox_mr (id INT PRIMARY KEY, note VARCHAR(64));
	 INSERT INTO awsbox_mr (id, note) VALUES (1, 'pre-failover')
	 ON DUPLICATE KEY UPDATE note = VALUES(note);" >/dev/null

wait_note "$R1_PORT" "$W_USER" "$W_PASS" 1 pre-failover >/dev/null
wait_note "$R2_PORT" "$W_USER" "$W_PASS" 1 pre-failover >/dev/null

echo "failover-db-cluster → ${READER1} (sibling ${READER2})"
aws rds failover-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--target-db-instance-identifier "$READER1" >/dev/null

# #827: cluster Port stays on the original writer publish port (forwarder).
CLUSTER_PORT=""
WRITER_ID=""
for _ in $(seq 1 45); do
	CLUSTER_PORT="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query 'DBClusters[0].Port' --output text)"
	WRITER_ID="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query "DBClusters[0].DBClusterMembers[?IsClusterWriter==\`true\`].DBInstanceIdentifier | [0]" \
		--output text)"
	if [[ "$CLUSTER_PORT" == "$W_PORT" && "$WRITER_ID" == "$READER1" ]]; then
		break
	fi
	sleep 2
done

[[ "$WRITER_ID" == "$READER1" ]] || {
	echo "FAIL: IsClusterWriter=${WRITER_ID} expected ${READER1}" >&2
	aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" >&2 || true
	exit 1
}
[[ "$CLUSTER_PORT" == "$W_PORT" ]] || {
	echo "FAIL: describe Port=${CLUSTER_PORT} expected stable cluster endpoint ${W_PORT}" >&2
	aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" >&2 || true
	exit 1
}

# Sibling still listed as a non-writer member; writes go via stable cluster Port.
MEMBERS="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
	--query 'DBClusters[0].DBClusterMembers[].DBInstanceIdentifier' --output text)"
echo "$MEMBERS" | grep -qw "$READER2" || {
	echo "FAIL: sibling ${READER2} missing from DBClusterMembers (${MEMBERS})" >&2
	exit 1
}
SIB_WRITER="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
	--query "DBClusters[0].DBClusterMembers[?DBInstanceIdentifier=='${READER2}'].IsClusterWriter | [0]" \
	--output text)"
[[ "$SIB_WRITER" == "False" || "$SIB_WRITER" == "false" ]] || {
	echo "FAIL: sibling IsClusterWriter=${SIB_WRITER}" >&2
	exit 1
}

wait_sql 127.0.0.1 "$CLUSTER_PORT" "$W_USER" "$W_PASS"
mysql_q 127.0.0.1 "$CLUSTER_PORT" "$W_USER" "$W_PASS" \
	"INSERT INTO awsbox_mr (id, note) VALUES (3, 'post-failover')
	 ON DUPLICATE KEY UPDATE note = VALUES(note);" >/dev/null
POST="$(mysql_q 127.0.0.1 "$CLUSTER_PORT" "$W_USER" "$W_PASS" \
	"SELECT note FROM awsbox_mr WHERE id = 3")"
[[ "$POST" == "post-failover" ]] || {
	echo "FAIL: promoted reader did not accept writes via cluster endpoint (got '${POST}')" >&2
	exit 1
}

# Sibling must replicate the new writer's post-failover row.
wait_note "$R2_PORT" "$W_USER" "$W_PASS" 3 post-failover >/dev/null \
	|| {
		echo "FAIL: sibling reader did not see post-failover write" >&2
		docker logs "localemu-rds-${READER2}" 2>&1 | tail -60 >&2 || true
		exit 1
	}

echo "OK: aurora-mysql multi-reader failover ${CLUSTER} writer=${READER1} sibling=${READER2} @ 127.0.0.1:${CLUSTER_PORT}"
