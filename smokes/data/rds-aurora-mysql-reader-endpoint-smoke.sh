#!/usr/bin/env bash
# #845: Aurora MySQL ReaderEndpoint uses a second stable forwarder port that
# round-robins over readers (read-only), not the writer; after failover it
# still answers (remaining reader, or writer when none left).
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
CLUSTER="awsbox-amysql-ro-${TS}"
READER1="${CLUSTER}-r1"
READER2="${CLUSTER}-r2"
DB="awsbox"
KEEP="${STACKWRANGLER_RDS_KEEP:-${AWSBOX_RDS_KEEP:-0}}"
RO_TAG="stackwrangler:reader-endpoint-port"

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

reader_endpoint_port() {
	local port="" tag_port="" docker_port=""
	tag_port="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query "DBClusters[0].TagList[?Key==\`${RO_TAG}\`].Value | [0]" \
		--output text 2>/dev/null || true)"
	if [[ "$tag_port" != "None" && -n "$tag_port" && "$tag_port" != "null" ]]; then
		port="$tag_port"
	fi
	docker_port="$(docker inspect -f '{{(index (index .NetworkSettings.Ports "3306/tcp") 0).HostPort}}' \
		"localemu-rds-${CLUSTER}-ro-endpoint" 2>/dev/null || true)"
	if [[ -z "$port" || "$port" == "None" ]]; then
		port="$docker_port"
	fi
	[[ -n "$port" && "$port" != "None" ]] || {
		echo "FAIL: reader endpoint port not found (tag=${tag_port:-none} docker=${docker_port:-none})" >&2
		return 1
	}
	# Prefer docker publish when both exist and disagree — live bind wins.
	if [[ -n "$docker_port" && "$docker_port" != "None" && "$docker_port" != "$port" ]]; then
		port="$docker_port"
	fi
	printf '%s' "$port"
}

echo "aurora-mysql cluster ${CLUSTER}"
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
	if [[ "$W_HOST" == "localhost" || "$W_HOST" == "127.0.0.1" || "$W_HOST" == "host.docker.internal" ]] \
		&& [[ "$W_PORT" != "None" && -n "$W_PORT" ]] \
		&& [[ "$W_ARN" == arn:aws:secretsmanager:* ]]; then
		break
	fi
	sleep 2
done
[[ -n "$W_PORT" && "$W_PORT" != "None" ]] || {
	echo "FAIL: writer endpoint ${W_HOST}:${W_PORT} arn=${W_ARN}" >&2
	exit 1
}
RO_HOST="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
	--query 'DBClusters[0].ReaderEndpoint' --output text)"
[[ "$RO_HOST" == "localhost" || "$RO_HOST" == "host.docker.internal" ]] && RO_HOST=127.0.0.1

W_JSON="$(aws secretsmanager get-secret-value --secret-id "$W_ARN" --query SecretString --output text)"
W_USER="$(secret_field "$W_JSON" username)"
W_PASS="$(secret_field "$W_JSON" password)"
wait_sql 127.0.0.1 "$W_PORT" "$W_USER" "$W_PASS"

WRITER_HOSTNAME="$(docker inspect -f '{{.Config.Hostname}}' "localemu-rds-${CLUSTER}")"

mysql_q 127.0.0.1 "$W_PORT" "$W_USER" "$W_PASS" \
	"CREATE TABLE IF NOT EXISTS awsbox_ro_ep (id INT PRIMARY KEY, note VARCHAR(64));
	 INSERT INTO awsbox_ro_ep (id, note) VALUES (1, 'via-writer')
	 ON DUPLICATE KEY UPDATE note = VALUES(note);" >/dev/null

create_reader() {
	local id="$1"
	echo "reader instance ${id}"
	aws rds create-db-instance \
		--db-instance-identifier "$id" \
		--db-cluster-identifier "$CLUSTER" \
		--engine aurora-mysql \
		--engine-version 8.0 \
		--db-instance-class db.t3.micro >/dev/null
	local port=""
	for _ in $(seq 1 45); do
		port="$(aws rds describe-db-instances --db-instance-identifier "$id" \
			--query 'DBInstances[0].Endpoint.Port' --output text)"
		if [[ -n "$port" && "$port" != "None" && "$port" != "$W_PORT" ]]; then
			break
		fi
		sleep 2
	done
	[[ -n "$port" && "$port" != "None" && "$port" != "$W_PORT" ]] || {
		echo "FAIL: reader ${id} port ${port}" >&2
		exit 1
	}
	wait_sql 127.0.0.1 "$port" "$W_USER" "$W_PASS"
	local note=""
	for _ in $(seq 1 30); do
		note="$(mysql_q 127.0.0.1 "$port" "$W_USER" "$W_PASS" \
			"SELECT note FROM awsbox_ro_ep WHERE id = 1" 2>/dev/null || true)"
		[[ "$note" == "via-writer" ]] && break
		sleep 2
	done
	[[ "$note" == "via-writer" ]] || {
		echo "FAIL: reader ${id} did not replicate writer row (got '${note}')" >&2
		exit 1
	}
	set +e
	local ro ro_rc
	ro="$(mysql_q 127.0.0.1 "$port" "$W_USER" "$W_PASS" \
		"INSERT INTO awsbox_ro_ep (id, note) VALUES (99, 'nope')" 2>&1)"
	ro_rc=$?
	set -e
	[[ "$ro_rc" -ne 0 ]]
	echo "$ro" | grep -qiE 'read-only|read only|ERROR 1290' || {
		echo "FAIL: reader ${id} accepted a write: $ro" >&2
		exit 1
	}
	printf '%s' "$port"
}

create_reader "$READER1" >/dev/null
create_reader "$READER2" >/dev/null
R1_HOST="$(docker inspect -f '{{.Config.Hostname}}' "localemu-rds-${READER1}")"
R2_HOST="$(docker inspect -f '{{.Config.Hostname}}' "localemu-rds-${READER2}")"

# Force describe to refresh forwarder targets after both readers exist.
aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" >/dev/null
RO_PORT="$(reader_endpoint_port)"
[[ "$RO_PORT" != "$W_PORT" ]] || {
	echo "FAIL: reader endpoint port ${RO_PORT} matches writer port" >&2
	exit 1
}
wait_sql "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS"

# ≥2 readers: connections via ReaderEndpoint must land on readers, never writer.
seen_r1=0
seen_r2=0
for _ in $(seq 1 12); do
	hn="$(mysql_q "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS" 'SELECT @@hostname')"
	[[ "$hn" != "$WRITER_HOSTNAME" ]] || {
		echo "FAIL: reader endpoint reached writer hostname ${hn}" >&2
		exit 1
	}
	if [[ "$hn" == "$R1_HOST" ]]; then
		seen_r1=1
	elif [[ "$hn" == "$R2_HOST" ]]; then
		seen_r2=1
	else
		echo "FAIL: reader endpoint reached unexpected host ${hn} (want ${R1_HOST}|${R2_HOST})" >&2
		exit 1
	fi
	# Must be read-only through the forwarder too.
	set +e
	ro="$(mysql_q "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS" \
		"INSERT INTO awsbox_ro_ep (id, note) VALUES (98, 'nope')" 2>&1)"
	ro_rc=$?
	set -e
	[[ "$ro_rc" -ne 0 ]]
	echo "$ro" | grep -qiE 'read-only|read only|ERROR 1290' || {
		echo "FAIL: reader endpoint accepted a write: $ro" >&2
		exit 1
	}
	note="$(mysql_q "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS" \
		"SELECT note FROM awsbox_ro_ep WHERE id = 1")"
	[[ "$note" == "via-writer" ]] || {
		echo "FAIL: reader endpoint read got '${note}'" >&2
		exit 1
	}
done
[[ "$seen_r1" == 1 && "$seen_r2" == 1 ]] || {
	echo "FAIL: expected round-robin across both readers (r1=${seen_r1} r2=${seen_r2})" >&2
	exit 1
}
RO_PORT_BEFORE="$RO_PORT"

echo "failover → ${READER1}"
aws rds failover-db-cluster \
	--db-cluster-identifier "$CLUSTER" \
	--target-db-instance-identifier "$READER1" >/dev/null

for _ in $(seq 1 30); do
	WRITER_ID="$(aws rds describe-db-clusters --db-cluster-identifier "$CLUSTER" \
		--query "DBClusters[0].DBClusterMembers[?IsClusterWriter==\`true\`].DBInstanceIdentifier | [0]" \
		--output text)"
	[[ "$WRITER_ID" == "$READER1" ]] && break
	sleep 2
done
[[ "$WRITER_ID" == "$READER1" ]] || {
	echo "FAIL: IsClusterWriter=${WRITER_ID} expected ${READER1}" >&2
	exit 1
}

RO_PORT="$(reader_endpoint_port)"
[[ "$RO_PORT" == "$RO_PORT_BEFORE" ]] || {
	echo "FAIL: reader endpoint port moved ${RO_PORT_BEFORE} -> ${RO_PORT} on failover" >&2
	exit 1
}
wait_sql "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS"
# One reader left (r2): forwarder should reach it (read-only).
hn="$(mysql_q "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS" 'SELECT @@hostname')"
[[ "$hn" == "$R2_HOST" ]] || {
	echo "FAIL: after failover reader endpoint reached ${hn}, want remaining reader ${R2_HOST}" >&2
	exit 1
}
note="$(mysql_q "$RO_HOST" "$RO_PORT" "$W_USER" "$W_PASS" \
	"SELECT note FROM awsbox_ro_ep WHERE id = 1")"
[[ "$note" == "via-writer" ]] || {
	echo "FAIL: after failover reader endpoint read got '${note}'" >&2
	exit 1
}

# Teardown: delete readers + cluster removes the forwarder.
if [[ "$KEEP" != "1" ]]; then
	aws rds delete-db-instance --db-instance-identifier "$READER2" --skip-final-snapshot >/dev/null
	aws rds delete-db-instance --db-instance-identifier "$READER1" --skip-final-snapshot >/dev/null
	aws rds delete-db-cluster --db-cluster-identifier "$CLUSTER" --skip-final-snapshot >/dev/null
	gone=0
	for _ in $(seq 1 15); do
		docker inspect "localemu-rds-${CLUSTER}-ro-endpoint" >/dev/null 2>&1 || { gone=1; break; }
		sleep 2
	done
	[[ "$gone" == 1 ]] || {
		echo "FAIL: localemu-rds-${CLUSTER}-ro-endpoint still exists after delete" >&2
		exit 1
	}
fi

echo "OK: aurora-mysql reader endpoint ${CLUSTER} ${RO_HOST}:${RO_PORT} RR readers; stable across failover"
