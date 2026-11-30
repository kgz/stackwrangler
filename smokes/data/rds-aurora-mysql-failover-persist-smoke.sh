#!/usr/bin/env bash
# #839: After FailoverDBCluster, PERSISTENCE=1 LocalEmu recreate keeps the
# promoted writer + stable cluster endpoint (forwarder). The demoted original
# writer must not resume as a second writable source.
#
# Requires an already-up stackwrangler compose project for this worktree.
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
CLUSTER="awsbox-amysql-fo-persist-${TS}"
READER="${CLUSTER}-r"
USER="awsbox"
PASS="AwsboxRds1!"
DB="awsbox"
WRITER_PORT=$((18000 + (TS % 1000)))
READER_PORT=$((WRITER_PORT + 1))
KEEP="${STACKWRANGLER_RDS_KEEP:-${AWSBOX_RDS_KEEP:-0}}"
OVERRIDE="${TMPDIR:-/tmp}/awsbox-amysql-fo-persist-override-${TS}.yml"
STATE_VOL="awsl-amysql-fo-persist-${TS}"
PROJECT="$(basename "$ROOT")"
COMPOSE=(docker compose -p "$PROJECT" -f "$ROOT/docker-compose.yml" -f "$OVERRIDE")
BASE_COMPOSE=(docker compose -p "$PROJECT" -f "$ROOT/docker-compose.yml")

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
export AWS_MAX_ATTEMPTS=1
export AWS_PAGER=""

aws() {
	command aws --endpoint-url "$EP" --cli-read-timeout 300 --cli-connect-timeout 10 "$@"
}

mysql_q() {
	local port="$1" sql="$2"
	MYSQL_PWD="$PASS" mysql --protocol=tcp --get-server-public-key --connect-timeout=5 \
		-h 127.0.0.1 -P "$port" -u "$USER" "$DB" -N -e "$sql"
}

wait_localemu() {
	local code=""
	for _ in $(seq 1 90); do
		code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "${EP}/" || true)"
		[[ "$code" =~ ^[12345][0-9][0-9]$ ]] && return 0
		sleep 2
	done
	echo "FAIL: LocalEmu not ready (http ${code:-none})" >&2
	return 1
}

restore_default_localstack() {
	rm -f "$OVERRIDE"
	"${BASE_COMPOSE[@]}" up -d --force-recreate --no-deps localstack >/dev/null 2>&1 || true
	wait_localemu >/dev/null 2>&1 || true
	docker volume rm "$STATE_VOL" >/dev/null 2>&1 || true
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	aws rds delete-db-instance --db-instance-identifier "$READER" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CLUSTER" --skip-final-snapshot >/dev/null 2>&1 || true
	docker rm -f \
		"localemu-rds-${READER}" \
		"localemu-rds-${CLUSTER}" \
		"localemu-rds-${CLUSTER}-endpoint" >/dev/null 2>&1 || true
	restore_default_localstack
}
trap cleanup EXIT

command -v mysql >/dev/null || {
	echo "FAIL: mysql client required" >&2
	exit 1
}

cat >"$OVERRIDE" <<YAML
services:
  localstack:
    stop_grace_period: 90s
    environment:
      PERSISTENCE: "1"
    volumes:
      - ${STATE_VOL}:/var/lib/localemu
volumes:
  ${STATE_VOL}:
    name: ${STATE_VOL}
YAML

wait_cluster_port() {
	local cid="$1" want="$2"
	local host="" port=""
	for _ in $(seq 1 120); do
		host="$(aws rds describe-db-clusters --db-cluster-identifier "$cid" \
			--query 'DBClusters[0].Endpoint' --output text 2>/dev/null || true)"
		port="$(aws rds describe-db-clusters --db-cluster-identifier "$cid" \
			--query 'DBClusters[0].Port' --output text 2>/dev/null || true)"
		if [[ "$port" == "$want" ]] && [[ "$host" == "localhost" || "$host" == "127.0.0.1" ]]; then
			echo "${host} ${port}"
			return 0
		fi
		sleep 2
	done
	echo "FAIL: cluster Endpoint/Port host=${host:-none} port=${port:-none} want ${want}" >&2
	return 1
}

wait_instance_port() {
	local id="$1" want="$2"
	local host="" port=""
	for _ in $(seq 1 120); do
		host="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Address' --output text 2>/dev/null || true)"
		port="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Port' --output text 2>/dev/null || true)"
		if [[ "$port" == "$want" ]] && [[ "$host" == "localhost" || "$host" == "127.0.0.1" ]]; then
			echo "${host} ${port}"
			return 0
		fi
		sleep 2
	done
	echo "FAIL: instance ${id} Endpoint host=${host:-none} port=${port:-none} want ${want}" >&2
	return 1
}

wait_mysql() {
	local port="$1"
	local i
	for i in $(seq 1 60); do
		if mysql_q "$port" 'SELECT 1' >/dev/null 2>&1; then
			return 0
		fi
		sleep 2
	done
	echo "FAIL: mysql not ready on 127.0.0.1:${port}" >&2
	return 1
}

wait_writer_id() {
	local want="$1"
	local got=""
	for _ in $(seq 1 60); do
		got="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
			--query "DBClusters[0].DBClusterMembers[?IsClusterWriter==\`true\`].DBInstanceIdentifier | [0]" \
			--output text 2>/dev/null || true)"
		[[ "$got" == "$want" ]] && { echo "$got"; return 0; }
		sleep 2
	done
	echo "FAIL: IsClusterWriter=${got:-none} want ${want}" >&2
	return 1
}

start_localstack_persist() {
	echo "start localstack (PERSISTENCE=1)"
	"${COMPOSE[@]}" up -d --no-deps localstack >/dev/null
	wait_localemu
	sleep 3
}

recreate_localstack_persist() {
	echo "recreate localstack (PERSISTENCE=1, stop+force)"
	"${COMPOSE[@]}" stop localstack >/dev/null
	"${COMPOSE[@]}" up -d --force-recreate --no-deps localstack >/dev/null
	wait_localemu
	sleep 8
}

LS_ID="$("${BASE_COMPOSE[@]}" ps -q localstack 2>/dev/null || true)"
[[ -n "$LS_ID" ]] || {
	echo "FAIL: localstack not up — run ./bin/stackwrangler up first" >&2
	exit 1
}

echo "== enable PERSISTENCE=1 + unique state volume ${STATE_VOL} =="
"${BASE_COMPOSE[@]}" stop localstack >/dev/null 2>&1 || true
start_localstack_persist

echo "== create aurora-mysql cluster ${CLUSTER} --port ${WRITER_PORT} =="
aws rds create-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--database-name "$DB" \
	--port "$WRITER_PORT" >/dev/null

wait_cluster_port "$CLUSTER" "$WRITER_PORT" >/dev/null
wait_mysql "$WRITER_PORT"

echo "== create reader ${READER} --port ${READER_PORT} =="
aws rds create-db-instance \
	--db-instance-identifier "$READER" \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--db-instance-class db.t3.micro \
	--port "$READER_PORT" >/dev/null

wait_instance_port "$READER" "$READER_PORT" >/dev/null
wait_mysql "$READER_PORT"

mysql_q "$WRITER_PORT" \
	"CREATE TABLE IF NOT EXISTS fo_persist (id INT PRIMARY KEY, note VARCHAR(64));
	 INSERT INTO fo_persist (id, note) VALUES (1, 'pre-failover')
	 ON DUPLICATE KEY UPDATE note = VALUES(note);" >/dev/null

NOTE=""
for _ in $(seq 1 30); do
	NOTE="$(mysql_q "$READER_PORT" "SELECT note FROM fo_persist WHERE id = 1" 2>/dev/null || true)"
	[[ "$NOTE" == "pre-failover" ]] && break
	sleep 2
done
[[ "$NOTE" == "pre-failover" ]] || {
	echo "FAIL: reader did not replicate (got '${NOTE}')" >&2
	exit 1
}

echo "== failover-db-cluster → ${READER} =="
aws rds failover-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--target-db-instance-identifier "$READER" >/dev/null

wait_writer_id "$READER" >/dev/null
W_PORT_AFTER_FO="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
	--query 'DBClusters[0].Port' --output text)"
[[ "$W_PORT_AFTER_FO" == "$WRITER_PORT" ]] || {
	echo "FAIL: cluster Port moved ${WRITER_PORT} -> ${W_PORT_AFTER_FO} on failover" >&2
	exit 1
}

wait_mysql "$WRITER_PORT"
mysql_q "$WRITER_PORT" \
	"INSERT INTO fo_persist (id, note) VALUES (2, 'post-failover')
	 ON DUPLICATE KEY UPDATE note = VALUES(note);" >/dev/null
POST="$(mysql_q "$WRITER_PORT" "SELECT note FROM fo_persist WHERE id = 2")"
[[ "$POST" == "post-failover" ]] || {
	echo "FAIL: cluster endpoint write after failover (got '${POST}')" >&2
	exit 1
}

# Demoted original writer must stay stopped (forwarder holds its port).
OLD_STATE="$(docker inspect -f '{{.State.Running}}' "localemu-rds-${CLUSTER}" 2>/dev/null || echo missing)"
[[ "$OLD_STATE" == "false" || "$OLD_STATE" == "missing" ]] || {
	echo "FAIL: demoted writer still running before recreate (Running=${OLD_STATE})" >&2
	exit 1
}

echo "== PERSISTENCE LocalEmu recreate (RDS containers kept; orch + forwarder rehydrate) =="
recreate_localstack_persist

WRITER_AFTER="$(wait_writer_id "$READER")"
[[ "$WRITER_AFTER" == "$READER" ]] || {
	echo "FAIL: IsClusterWriter=${WRITER_AFTER} after recreate want ${READER}" >&2
	exit 1
}

PORT_AFTER="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
	--query 'DBClusters[0].Port' --output text)"
[[ "$PORT_AFTER" == "$WRITER_PORT" ]] || {
	echo "FAIL: cluster Port after recreate ${PORT_AFTER} want ${WRITER_PORT}" >&2
	exit 1
}

wait_mysql "$WRITER_PORT"
mysql_q "$WRITER_PORT" \
	"INSERT INTO fo_persist (id, note) VALUES (3, 'after-recreate')
	 ON DUPLICATE KEY UPDATE note = VALUES(note);" >/dev/null
AFTER="$(mysql_q "$WRITER_PORT" "SELECT note FROM fo_persist WHERE id = 3")"
[[ "$AFTER" == "after-recreate" ]] || {
	echo "FAIL: cluster endpoint write after recreate (got '${AFTER}')" >&2
	exit 1
}

# Prove the write landed on the promoted writer, not a revived old writer.
EP_HOST="$(mysql_q "$WRITER_PORT" 'SELECT @@hostname')"
NEW_HOST="$(docker inspect -f '{{.Config.Hostname}}' "localemu-rds-${READER}")"
[[ "$EP_HOST" == "$NEW_HOST" ]] || {
	echo "FAIL: cluster endpoint reached ${EP_HOST}, promoted writer is ${NEW_HOST}" >&2
	exit 1
}

OLD_STATE_AFTER="$(docker inspect -f '{{.State.Running}}' "localemu-rds-${CLUSTER}" 2>/dev/null || echo missing)"
[[ "$OLD_STATE_AFTER" == "false" || "$OLD_STATE_AFTER" == "missing" ]] || {
	echo "FAIL: demoted writer resumed after recreate (Running=${OLD_STATE_AFTER})" >&2
	exit 1
}

echo "OK: failover + PERSISTENCE recreate kept writer ${READER} @ cluster endpoint 127.0.0.1:${WRITER_PORT}"
