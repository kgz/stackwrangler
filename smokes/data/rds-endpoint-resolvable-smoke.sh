#!/usr/bin/env bash
# DescribeDBInstances Endpoint.Address is reachable from a container and from
# the host network namespace (#846). Uses the API-returned address (not a
# hard-coded alias) with mysql VERIFY_IDENTITY + rds-ca.pem.
# Sad: a hostname not on the leaf fails VERIFY_IDENTITY (same port / CA).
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
DB_ID="awsbox-epres-${TS}"
CLUSTER="awsbox-epres-c-${TS}"
DB="awsbox"
PASS="EpResSmokePass1a"
KEEP="${STACKWRANGLER_RDS_KEEP:-${AWSBOX_RDS_KEEP:-0}}"
CA_PATH="${ROOT}/.awsbox/tls/rds-ca.pem"
HOSTS_HINT="${ROOT}/.awsbox/rds.hosts"

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
export AWS_MAX_ATTEMPTS=1
export AWS_PAGER=""

aws() {
	command aws --endpoint-url "$EP" --cli-read-timeout 300 --cli-connect-timeout 10 "$@"
}

writer_container() {
	docker ps -q --filter "label=localemu.cluster-id=${CLUSTER}" --filter "label=localemu.is-writer=true" | head -1
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	local w
	w="$(writer_container 2>/dev/null || true)"
	w="$([[ -n "$w" ]] && docker inspect -f '{{index .Config.Labels "localemu.db-instance-id"}}' "$w" 2>/dev/null || true)"
	aws rds delete-db-instance --db-instance-identifier "$DB_ID" --skip-final-snapshot >/dev/null 2>&1 || true
	aws rds delete-db-cluster --db-cluster-identifier "$CLUSTER" --skip-final-snapshot >/dev/null 2>&1 || true
	docker rm -f "localemu-rds-${DB_ID}" >/dev/null 2>&1 || true
	docker volume rm "localemu-rds-${DB_ID}-data" >/dev/null 2>&1 || true
	if [[ -n "$w" ]]; then
		docker rm -f "localemu-rds-${w}" >/dev/null 2>&1 || true
		docker volume rm "localemu-rds-${w}-data" >/dev/null 2>&1 || true
	fi
	docker network rm "localemu-aurora-${CLUSTER}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

command -v docker >/dev/null || {
	echo "FAIL: docker required" >&2
	exit 1
}

wait_available() {
	local id="$1" desc status host port
	for _ in $(seq 1 90); do
		desc="$(aws rds describe-db-instances --db-instance-identifier "$id" 2>/dev/null || true)"
		status="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["DBInstances"][0].get("DBInstanceStatus",""))' "$desc" 2>/dev/null || true)"
		if [[ "$status" == "available" ]]; then
			host="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["DBInstances"][0]["Endpoint"]["Address"])' "$desc")"
			port="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["DBInstances"][0]["Endpoint"]["Port"])' "$desc")"
			printf '%s %s\n' "$host" "$port"
			return 0
		fi
		[[ "$status" == "create-failed" ]] && break
		sleep 2
	done
	echo "FAIL: ${id} never available (${status:-none})" >&2
	return 1
}

# mysql in a throwaway container: client_q <docker-run-args...> -- <host> <port>
client_q() {
	local net=() host port
	while [[ "$1" != "--" ]]; do
		net+=("$1")
		shift
	done
	shift
	host="$1" port="$2"
	docker run --rm "${net[@]}" -v "${CA_PATH}:/rds-ca.pem:ro" -e MYSQL_PWD="$PASS" \
		--entrypoint mysql "$IMAGE" --protocol=tcp --connect-timeout=5 \
		--ssl-mode=VERIFY_IDENTITY --ssl-ca=/rds-ca.pem \
		-h "$host" -P "$port" -u awsbox "$DB" -N -e 'SELECT 1' 2>&1
}

expect_ok() {
	local label="$1" out
	shift
	for _ in $(seq 1 30); do
		out="$(client_q "$@" || true)"
		[[ "$(tail -1 <<<"$out")" == "1" ]] && {
			echo "  ok ${label}"
			return 0
		}
		grep -qiE 'certificate|identity|SSL' <<<"$out" && break
		sleep 2
	done
	echo "FAIL: VERIFY_IDENTITY via ${label}: ${out}" >&2
	exit 1
}

# Wrong hostname that resolves to the same publish path must not verify.
expect_identity_fail() {
	local label="$1" out
	shift
	out="$(client_q "$@" || true)"
	if [[ "$(tail -1 <<<"$out")" == "1" ]]; then
		echo "FAIL: VERIFY_IDENTITY via ${label} unexpectedly passed" >&2
		exit 1
	fi
	grep -qiE 'certificate|identity|SSL|verify' <<<"$out" || {
		echo "FAIL: ${label} failed without TLS verify error: ${out}" >&2
		exit 1
	}
	echo "  ok rejected ${label}"
}

echo "create mysql ${DB_ID}"
aws rds create-db-instance \
	--db-instance-identifier "$DB_ID" \
	--db-instance-class db.t3.micro \
	--engine mysql \
	--engine-version 8.0 \
	--master-username awsbox \
	--master-user-password "$PASS" \
	--allocated-storage 20 \
	--db-name "$DB" >/dev/null

read -r ADDR PORT <<<"$(wait_available "$DB_ID")"
echo "describe Address=${ADDR} Port=${PORT}"
[[ "$ADDR" == "host.docker.internal" ]] || {
	echo "FAIL: expected Endpoint.Address=host.docker.internal got ${ADDR}" >&2
	exit 1
}
[[ -f "$CA_PATH" ]] || {
	echo "FAIL: missing published RDS CA at ${CA_PATH}" >&2
	exit 1
}
[[ -f "$HOSTS_HINT" ]] || {
	echo "FAIL: missing ${HOSTS_HINT} (host mapping hint)" >&2
	exit 1
}
grep -q "host.docker.internal" "$HOSTS_HINT" || {
	echo "FAIL: ${HOSTS_HINT} missing host.docker.internal" >&2
	exit 1
}
IMAGE="$(docker inspect -f '{{.Config.Image}}' "localemu-rds-${DB_ID}")"

echo "container (workload ns): API Address + published port"
expect_ok "container ${ADDR}:${PORT}" \
	--add-host host.docker.internal:host-gateway -- "$ADDR" "$PORT"

echo "host network ns: API Address via loopback mapping (Docker Desktop HDI caveat)"
expect_ok "host-net ${ADDR}:${PORT}" \
	--network host --add-host host.docker.internal:127.0.0.1 -- "$ADDR" "$PORT"

BAD_HOST="awsbox-epres-not-on-cert-${TS}.invalid"
echo "sad: VERIFY_IDENTITY fails for hostname not on the leaf (${BAD_HOST})"
expect_identity_fail "${BAD_HOST}:${PORT}" \
	--add-host "${BAD_HOST}:host-gateway" -- "$BAD_HOST" "$PORT"

echo "create aurora-mysql ${CLUSTER}"
aws rds create-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--engine aurora-mysql \
	--engine-version 8.0 \
	--master-username awsbox \
	--master-user-password "$PASS" \
	--database-name "$DB" >/dev/null
W=""
for _ in $(seq 1 90); do
	W="$(writer_container)"
	[[ -n "$W" ]] && break
	sleep 2
done
[[ -n "$W" ]] || {
	echo "FAIL: no aurora writer container for ${CLUSTER}" >&2
	exit 1
}
C_ADDR=""
C_PORT=""
for _ in $(seq 1 90); do
	C_ADDR="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" --query 'DBClusters[0].Endpoint' --output text 2>/dev/null || true)"
	C_PORT="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" --query 'DBClusters[0].Port' --output text 2>/dev/null || true)"
	[[ "$C_ADDR" == "host.docker.internal" && "$C_PORT" =~ ^[0-9]+$ ]] && break
	sleep 2
done
[[ "$C_ADDR" == "host.docker.internal" ]] || {
	echo "FAIL: cluster Endpoint=${C_ADDR} want host.docker.internal" >&2
	exit 1
}
[[ "$C_PORT" =~ ^[0-9]+$ ]] || {
	echo "FAIL: no cluster port for ${CLUSTER}" >&2
	exit 1
}
echo "cluster Endpoint=${C_ADDR} Port=${C_PORT}"
expect_ok "container cluster ${C_ADDR}:${C_PORT}" \
	--add-host host.docker.internal:host-gateway -- "$C_ADDR" "$C_PORT"

echo "OK rds-endpoint-resolvable-smoke"
