#!/usr/bin/env bash
# Stable selectable RDS host ports (#705): --port / tag, reboot, conflict,
# CreateDBCluster unpinned (no engine-default pin) + pinned writer port.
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
ID="awsbox-rds-port-${TS}"
ID2="awsbox-rds-port2-${TS}"
IDT="awsbox-rds-portt-${TS}"
CID_FREE="awsbox-rds-clfree-${TS}"
CID_PIN="awsbox-rds-clpin-${TS}"
CID_HELD="awsbox-rds-clheld-${TS}"
USER="awsbox"
PASS="AwsboxRds1!"
DB="awsbox"
# High ports avoid colliding with host postgres/mysql.
HOST_PORT="$(rds_free_host_port $((13000 + 2 * (TS % 1000))))"
TAG_PORT="$(rds_free_host_port $((HOST_PORT + 2)))"
CLUSTER_PORT="$(rds_free_host_port $((TAG_PORT + 2)))"
KEEP="${STACKWRANGLER_RDS_KEEP:-${AWSBOX_RDS_KEEP:-0}}"

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"

aws() {
	# CreateDBCluster can exceed the default read timeout while the writer image starts.
	command aws --endpoint-url "$EP" --cli-read-timeout 300 --cli-connect-timeout 10 "$@"
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	aws rds delete-db-instance --db-instance-identifier "$ID" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-instance --db-instance-identifier "$ID2" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-instance --db-instance-identifier "$IDT" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CID_FREE" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CID_PIN" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CID_HELD" --skip-final-snapshot >/dev/null 2>&1 || true
}
trap cleanup EXIT

command -v psql >/dev/null || {
	echo "FAIL: psql required for RDS host-port smoke" >&2
	exit 1
}
command -v mysql >/dev/null || {
	echo "FAIL: mysql client required for CreateDBCluster host-port assertions" >&2
	exit 1
}

wait_endpoint() {
	local id="$1" want="${2:-}"
	local host="" port=""
	for _ in $(seq 1 90); do
		host="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Address' --output text 2>/dev/null || true)"
		port="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Port' --output text 2>/dev/null || true)"
		if [[ -n "$port" && "$port" != "None" ]]; then
			if [[ -z "$want" || "$port" == "$want" ]]; then
				echo "${host:-127.0.0.1} ${port}"
				return 0
			fi
		fi
		sleep 2
	done
	echo "FAIL: no endpoint port for ${id} (want=${want:-any})" >&2
	return 1
}

wait_psql() {
	local host="$1" port="$2"
	for _ in $(seq 1 60); do
		if PGPASSWORD="$PASS" psql -h "$host" -p "$port" -U "$USER" -d "$DB" -c 'SELECT 1' >/dev/null 2>&1; then
			return 0
		fi
		sleep 2
	done
	echo "FAIL: psql not ready on ${host}:${port}" >&2
	return 1
}

echo "create with --port ${HOST_PORT}"
aws rds create-db-instance \
	--db-instance-identifier "$ID" \
	--db-instance-class db.t3.micro \
	--engine postgres \
	--engine-version 16.3 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" \
	--port "$HOST_PORT" >/dev/null

read -r HOST PORT < <(wait_endpoint "$ID" "$HOST_PORT")
HOST="$(rds_host_dial "${HOST:-127.0.0.1}")"
[[ "$PORT" == "$HOST_PORT" ]] || {
	echo "FAIL: describe Port=${PORT} want ${HOST_PORT}" >&2
	exit 1
}
wait_psql "$HOST" "$PORT"
PGPASSWORD="$PASS" psql -h "$HOST" -p "$PORT" -U "$USER" -d "$DB" -v ON_ERROR_STOP=1 \
	-c "CREATE TABLE IF NOT EXISTS port_smoke (id int PRIMARY KEY); INSERT INTO port_smoke VALUES (1) ON CONFLICT DO NOTHING;"

echo "reboot keeps host port"
aws rds reboot-db-instance --db-instance-identifier "$ID" >/dev/null
read -r HOST2 PORT2 < <(wait_endpoint "$ID" "$HOST_PORT")
HOST2="$(rds_host_dial "${HOST2:-127.0.0.1}")"
[[ "$PORT2" == "$HOST_PORT" ]] || {
	echo "FAIL: after reboot Port=${PORT2} want ${HOST_PORT}" >&2
	exit 1
}
wait_psql "$HOST2" "$PORT2"

echo "conflict on same --port returns clear error"
set +e
ERR="$(aws rds create-db-instance \
	--db-instance-identifier "$ID2" \
	--db-instance-class db.t3.micro \
	--engine postgres \
	--engine-version 16.3 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" \
	--port "$HOST_PORT" 2>&1)"
RC=$?
set -e
[[ "$RC" -ne 0 ]] || {
	echo "FAIL: expected port conflict to fail" >&2
	exit 1
}
echo "$ERR" | grep -qiE 'Host port|already in use|InvalidParameterValue' || {
	echo "FAIL: conflict error unclear: ${ERR}" >&2
	exit 1
}

# LocalEmu's in-netns probe cannot see host-only listeners; Docker start fails
# instead and must still surface as a clear 400 with no moto record (#1014).
HOLD_PORT="$(rds_free_host_port $((CLUSTER_PORT + 2)))"
echo "host-only listener on --port ${HOLD_PORT} returns clear error"
python3 -c 'import socket,sys,time
s=socket.socket(); s.bind(("0.0.0.0",int(sys.argv[1]))); s.listen(); time.sleep(120)' "$HOLD_PORT" &
HOLD_PID=$!
sleep 1
set +e
ERR="$(aws rds create-db-instance \
	--db-instance-identifier "$ID2" \
	--db-instance-class db.t3.micro \
	--engine postgres \
	--engine-version 16.3 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" \
	--port "$HOLD_PORT" 2>&1)"
RC=$?
set -e
kill "$HOLD_PID" 2>/dev/null || true
wait "$HOLD_PID" 2>/dev/null || true
[[ "$RC" -ne 0 ]] || {
	echo "FAIL: expected host-held port to fail" >&2
	exit 1
}
echo "$ERR" | grep -qiE 'Host port .* already in use' || {
	echo "FAIL: host-held port error unclear: ${ERR}" >&2
	exit 1
}
if aws rds describe-db-instances --db-instance-identifier "$ID2" >/dev/null 2>&1; then
	echo "FAIL: ${ID2} left behind after host-held port conflict" >&2
	exit 1
fi

echo "create via stackwrangler:host-port tag → ${TAG_PORT}"
aws rds create-db-instance \
	--db-instance-identifier "$IDT" \
	--db-instance-class db.t3.micro \
	--engine postgres \
	--engine-version 16.3 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" \
	--tags "Key=stackwrangler:host-port,Value=${TAG_PORT}" >/dev/null

read -r HOSTT PORTT < <(wait_endpoint "$IDT" "$TAG_PORT")
HOSTT="$(rds_host_dial "${HOSTT:-127.0.0.1}")"
[[ "$PORTT" == "$TAG_PORT" ]] || {
	echo "FAIL: tag Port=${PORTT} want ${TAG_PORT}" >&2
	exit 1
}
wait_psql "$HOSTT" "$PORTT"

wait_cluster_port() {
	local cid="$1" want="${2:-}"
	local port=""
	for _ in $(seq 1 90); do
		port="$(aws rds describe-db-clusters --db-cluster-identifier "$cid" \
			--query 'DBClusters[0].Port' --output text 2>/dev/null || true)"
		if [[ -n "$port" && "$port" != "None" ]]; then
			if [[ -z "$want" || "$port" == "$want" ]]; then
				echo "$port"
				return 0
			fi
		fi
		sleep 2
	done
	echo "FAIL: no cluster Port for ${cid} (want=${want:-any})" >&2
	return 1
}

wait_mysql() {
	local port="$1"
	for _ in $(seq 1 60); do
		if MYSQL_PWD="$PASS" mysql --protocol=tcp --get-server-public-key --connect-timeout=5 \
			-h 127.0.0.1 -P "$port" -u "$USER" "$DB" -e 'SELECT 1' >/dev/null 2>&1; then
			return 0
		fi
		sleep 2
	done
	echo "FAIL: mysql not ready on 127.0.0.1:${port}" >&2
	return 1
}

echo "CreateDBCluster unpinned must not publish engine Port 3306/5432"
aws rds create-db-cluster \
	--db-cluster-identifier "$CID_FREE" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--database-name "$DB" >/dev/null
FREE_PORT="$(wait_cluster_port "$CID_FREE")"
[[ "$FREE_PORT" != "3306" && "$FREE_PORT" != "5432" ]] || {
	echo "FAIL: unpinned cluster pinned engine Port ${FREE_PORT}" >&2
	exit 1
}
wait_mysql "$FREE_PORT"
echo "OK: unpinned cluster writer on ephemeral ${FREE_PORT}"

echo "CreateDBCluster --port ${CLUSTER_PORT} publishes that host port"
aws rds create-db-cluster \
	--db-cluster-identifier "$CID_PIN" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--database-name "$DB" \
	--port "$CLUSTER_PORT" >/dev/null
PIN_PORT="$(wait_cluster_port "$CID_PIN" "$CLUSTER_PORT")"
[[ "$PIN_PORT" == "$CLUSTER_PORT" ]] || {
	echo "FAIL: pinned cluster Port=${PIN_PORT} want ${CLUSTER_PORT}" >&2
	exit 1
}
wait_mysql "$PIN_PORT"
echo "OK: pinned cluster writer on ${CLUSTER_PORT}"

# Same host-only conflict for the cluster writer: 400 and nothing left (#1016).
CL_HOLD_PORT="$(rds_free_host_port $((HOLD_PORT + 2)))"
echo "CreateDBCluster on host-held --port ${CL_HOLD_PORT} returns clear error, no leftovers"
python3 -c 'import socket,sys,time
s=socket.socket(); s.bind(("0.0.0.0",int(sys.argv[1]))); s.listen(); time.sleep(300)' "$CL_HOLD_PORT" &
HOLD_PID=$!
sleep 1
set +e
ERR="$(aws rds create-db-cluster \
	--db-cluster-identifier "$CID_HELD" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--database-name "$DB" \
	--port "$CL_HOLD_PORT" 2>&1)"
RC=$?
set -e
kill "$HOLD_PID" 2>/dev/null || true
wait "$HOLD_PID" 2>/dev/null || true
[[ "$RC" -ne 0 ]] || {
	echo "FAIL: expected host-held cluster port to fail" >&2
	exit 1
}
echo "$ERR" | grep -qiE 'InvalidParameterValue.*Host port .* already in use' || {
	echo "FAIL: host-held cluster port error unclear: ${ERR}" >&2
	exit 1
}
set +e
ERR="$(aws rds describe-db-clusters --db-cluster-identifier "$CID_HELD" 2>&1)"
RC=$?
set -e
if [[ "$RC" -eq 0 ]] || ! echo "$ERR" | grep -q 'DBClusterNotFound'; then
	echo "FAIL: ${CID_HELD} cluster record left behind: ${ERR}" >&2
	exit 1
fi
LEFT="$(docker ps -a --format '{{.Names}}' | grep -F "localemu-rds-${CID_HELD}" || true)"
[[ -z "$LEFT" ]] || {
	echo "FAIL: containers left behind: ${LEFT}" >&2
	exit 1
}
if docker network inspect "localemu-aurora-${CID_HELD}" >/dev/null 2>&1; then
	echo "FAIL: cluster network localemu-aurora-${CID_HELD} left behind" >&2
	exit 1
fi
echo "OK: host-held cluster port ${CL_HOLD_PORT} → 400, no leftovers"

echo "OK: rds stable host-port ${ID}@${HOST_PORT} tag=${TAG_PORT} reboot+conflict cluster free=${FREE_PORT} pin=${CLUSTER_PORT}"
