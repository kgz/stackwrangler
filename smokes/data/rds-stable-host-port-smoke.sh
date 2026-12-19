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
# Mixed case + DeletionProtection: Moto lowercases ids and refuses protected deletes (#1014/#1016).
ID_MIX="AwsBox-Rds-PortMix-${TS}"
CID_MIX="AwsBox-Rds-ClMix-${TS}"
ID_MY="awsbox-rds-mytls-${TS}"
HOLD_PID=""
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

release_hold() {
	[[ -n "$HOLD_PID" ]] || return 0
	kill "$HOLD_PID" 2>/dev/null || true
	wait "$HOLD_PID" 2>/dev/null || true
	HOLD_PID=""
}

# Docker-side fallbacks for ids whose moto record was never kept.
purge_docker_leftovers() {
	local lid
	for lid in "$@"; do
		lid="${lid,,}"
		docker ps -a --format '{{.Names}}' | grep -E "^localemu-rds-${lid}(-endpoint|-ro-endpoint)?$" \
			| xargs -r docker rm -f >/dev/null 2>&1 || true
		docker network rm "localemu-aurora-${lid}" >/dev/null 2>&1 || true
		docker volume rm -f "localemu-rds-${lid}-data" >/dev/null 2>&1 || true
		rm -rf "$ROOT/.awsbox/tls/rds-instances/${lid}"
	done
}

cleanup() {
	release_hold
	[[ "$KEEP" == "1" ]] && return 0
	aws rds delete-db-instance --db-instance-identifier "$ID" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-instance --db-instance-identifier "$ID2" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-instance --db-instance-identifier "$IDT" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CID_FREE" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CID_PIN" --skip-final-snapshot >/dev/null 2>&1 || true
	local held
	for held in "$ID2" "$ID_MIX" "$ID_MY"; do
		aws rds modify-db-instance --db-instance-identifier "$held" --no-deletion-protection --apply-immediately >/dev/null 2>&1 || true
		aws rds delete-db-instance --db-instance-identifier "$held" --skip-final-snapshot >/dev/null 2>&1 || true
	done
	for held in "$CID_HELD" "$CID_MIX"; do
		aws rds modify-db-cluster --db-cluster-identifier "$held" --no-deletion-protection --apply-immediately >/dev/null 2>&1 || true
		aws rds delete-db-cluster --db-cluster-identifier "$held" --skip-final-snapshot >/dev/null 2>&1 || true
	done
	purge_docker_leftovers "$ID2" "$ID_MIX" "$ID_MY" "$CID_HELD" "$CID_MIX"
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

# Bind a host-only listener (outside LocalEmu's netns) and wait until it holds the port.
hold_host_port() {
	local port="$1"
	release_hold
	python3 -c 'import socket,sys,time
s=socket.socket(); s.bind(("0.0.0.0",int(sys.argv[1]))); s.listen(); time.sleep(300)' "$port" &
	HOLD_PID=$!
	for _ in $(seq 1 50); do
		kill -0 "$HOLD_PID" 2>/dev/null || {
			echo "FAIL: host listener on ${port} exited early" >&2
			HOLD_PID=""
			return 1
		}
		if ! python3 -c 'import socket,sys
s=socket.socket()
try: s.bind(("0.0.0.0",int(sys.argv[1])))
except OSError: sys.exit(0)
sys.exit(1)' "$port"; then
			sleep 0.1
			continue
		fi
		return 0
	done
	echo "FAIL: host listener never bound ${port}" >&2
	return 1
}

assert_port_in_use_err() {
	local what="$1" rc="$2" err="$3"
	[[ "$rc" -ne 0 ]] || {
		echo "FAIL: expected ${what} to fail on host-held port" >&2
		exit 1
	}
	grep -qiE 'InvalidParameterValue.*Host port .* already in use' <<<"$err" || {
		echo "FAIL: ${what} host-held port error unclear: ${err}" >&2
		exit 1
	}
}

assert_no_docker_leftovers() {
	local id="${1,,}" left
	left="$(docker ps -a --format '{{.Names}}' | grep -E "^localemu-rds-${id}(-endpoint|-ro-endpoint)?$" || true)"
	[[ -z "$left" ]] || {
		echo "FAIL: containers left behind: ${left}" >&2
		exit 1
	}
	if docker volume inspect "localemu-rds-${id}-data" >/dev/null 2>&1; then
		echo "FAIL: volume localemu-rds-${id}-data left behind" >&2
		exit 1
	fi
	if docker network inspect "localemu-aurora-${id}" >/dev/null 2>&1; then
		echo "FAIL: cluster network localemu-aurora-${id} left behind" >&2
		exit 1
	fi
	if [[ -e "$ROOT/.awsbox/tls/rds-instances/${id}" ]]; then
		echo "FAIL: TLS leaf .awsbox/tls/rds-instances/${id} left behind" >&2
		exit 1
	fi
}

# create-db-instance on a host-held port: 400, no moto record, no Docker leftovers.
expect_instance_held() {
	local id="$1" port="$2" engine="$3" engine_ver="$4"
	shift 4
	local err rc
	hold_host_port "$port"
	set +e
	err="$(aws rds create-db-instance \
		--db-instance-identifier "$id" \
		--db-instance-class db.t3.micro \
		--engine "$engine" \
		--engine-version "$engine_ver" \
		--master-username "$USER" \
		--master-user-password "$PASS" \
		--allocated-storage 20 \
		--db-name "$DB" \
		--port "$port" "$@" 2>&1)"
	rc=$?
	set -e
	release_hold
	assert_port_in_use_err "create-db-instance ${id}" "$rc" "$err"
	set +e
	err="$(aws rds describe-db-instances --db-instance-identifier "$id" 2>&1)"
	rc=$?
	set -e
	if [[ "$rc" -eq 0 ]] || ! grep -q 'DBInstanceNotFound' <<<"$err"; then
		echo "FAIL: ${id} instance record left behind: ${err}" >&2
		exit 1
	fi
	assert_no_docker_leftovers "$id"
}

expect_cluster_held() {
	local id="$1" port="$2"
	shift 2
	local err rc
	hold_host_port "$port"
	set +e
	err="$(aws rds create-db-cluster \
		--db-cluster-identifier "$id" \
		--engine aurora-mysql \
		--engine-version 8.0 \
		--master-username "$USER" \
		--master-user-password "$PASS" \
		--database-name "$DB" \
		--port "$port" "$@" 2>&1)"
	rc=$?
	set -e
	release_hold
	assert_port_in_use_err "create-db-cluster ${id}" "$rc" "$err"
	set +e
	err="$(aws rds describe-db-clusters --db-cluster-identifier "$id" 2>&1)"
	rc=$?
	set -e
	if [[ "$rc" -eq 0 ]] || ! grep -q 'DBClusterNotFound' <<<"$err"; then
		echo "FAIL: ${id} cluster record left behind: ${err}" >&2
		exit 1
	fi
	assert_no_docker_leftovers "$id"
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
grep -qiE 'Host port|already in use|InvalidParameterValue' <<<"$ERR" || {
	echo "FAIL: conflict error unclear: ${ERR}" >&2
	exit 1
}

# LocalEmu's in-netns probe cannot see host-only listeners; Docker start fails
# instead and must still surface as a clear 400 with nothing left behind (#1014).
HOLD_PORT="$(rds_free_host_port $((CLUSTER_PORT + 2)))"
echo "host-only listener on --port ${HOLD_PORT} returns clear error, no leftovers"
expect_instance_held "$ID2" "$HOLD_PORT" postgres 16.3
echo "same for mixed-case MySQL id + --deletion-protection (TLS leaf minted, then rolled back)"
expect_instance_held "$ID_MIX" "$HOLD_PORT" mysql 8.0.39 --deletion-protection

# Normal DeleteDBInstance drops the MySQL TLS leaf too.
echo "delete-db-instance removes MySQL TLS leaf"
aws rds create-db-instance \
	--db-instance-identifier "$ID_MY" \
	--db-instance-class db.t3.micro \
	--engine mysql \
	--engine-version 8.0.39 \
	--master-username "$USER" \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" >/dev/null
wait_endpoint "$ID_MY" >/dev/null
[[ -d "$ROOT/.awsbox/tls/rds-instances/${ID_MY}" ]] || {
	echo "FAIL: no TLS leaf minted for ${ID_MY}" >&2
	exit 1
}
aws rds delete-db-instance --db-instance-identifier "$ID_MY" --skip-final-snapshot >/dev/null
[[ ! -e "$ROOT/.awsbox/tls/rds-instances/${ID_MY}" ]] || {
	echo "FAIL: TLS leaf left after delete-db-instance ${ID_MY}" >&2
	exit 1
}
assert_no_docker_leftovers "$ID_MY"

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
expect_cluster_held "$CID_HELD" "$CL_HOLD_PORT"
echo "same for mixed-case cluster id + --deletion-protection"
expect_cluster_held "$CID_MIX" "$CL_HOLD_PORT" --deletion-protection
echo "OK: host-held ports ${HOLD_PORT}/${CL_HOLD_PORT} → 400, no leftovers (incl. mixed-case + deletion protection)"

echo "OK: rds stable host-port ${ID}@${HOST_PORT} tag=${TAG_PORT} reboot+conflict cluster free=${FREE_PORT} pin=${CLUSTER_PORT}"
