#!/usr/bin/env bash
# #843: forced save failure for one store — ERROR + summary + _manifest.json
# errors; sibling stores still restore after recreate.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/localemu-ready.sh"

EMU="${STACKWRANGLER_IAM_ENDPOINT:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
TS="$(date +%s)"
SUFFIX="sw-persist-fail-${TS}"
VOL="sw-persist-fail-vol-${TS}"
FAIL_STORE="ssm.moto"
PROJECT="${COMPOSE_PROJECT_NAME:-$(basename "$ROOT")}"
COMPOSE=(docker compose -p "$PROJECT" -f "$ROOT/docker-compose.yml")
OVERRIDE="$(mktemp "${TMPDIR:-/tmp}/sw-persist-fail-XXXXXX.yml")"

BUCKET="${SUFFIX}-bkt"
SECRET_NAME="${SUFFIX}-secret"
SSM_NAME="/${SUFFIX}/param"
MARKER="persist-fail-${TS}"

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

aws_emu() { command aws --endpoint-url "$EMU" --region "$REGION" "$@"; }

wait_ready() { localemu_wait_ready "$EMU" "${1:-180}" || fail "LocalEmu not ready"; }

cleanup() {
	local rc=$?
	aws --endpoint-url "$EMU" --region "$REGION" s3 rb "s3://${BUCKET}" --force >/dev/null 2>&1 || true
	aws --endpoint-url "$EMU" --region "$REGION" secretsmanager delete-secret --secret-id "$SECRET_NAME" --force-delete-without-recovery >/dev/null 2>&1 || true
	aws --endpoint-url "$EMU" --region "$REGION" ssm delete-parameter --name "$SSM_NAME" >/dev/null 2>&1 || true
	rm -f "$OVERRIDE"
	if ! "${COMPOSE[@]}" up -d --force-recreate -V --no-deps localstack >/dev/null; then
		echo "FAIL: cleanup could not recreate localstack" >&2
		((rc)) || rc=1
	fi
	docker volume rm -f "$VOL" >/dev/null 2>&1 || true
	echo "== cleanup: wait for LocalEmu after recreate =="
	if ! localemu_wait_ready "$EMU" 180; then
		echo "FAIL: cleanup left LocalEmu unready" >&2
		((rc)) || rc=1
	fi
	exit "$rc"
}
trap cleanup EXIT

write_override() {
	local fail_env="$1"
	cat >"$OVERRIDE" <<EOF
services:
  localstack:
    environment:
      PERSISTENCE: "1"
      LOCALEMU_PERSIST_FAIL_STORE: "${fail_env}"
    volumes:
      - persist_localemu:/var/lib/localemu
volumes:
  persist_localemu:
    name: ${VOL}
EOF
}

localstack_cid() {
	"${COMPOSE[@]}" -f "$OVERRIDE" ps -q localstack 2>/dev/null || true
}

read_manifest() {
	# LocalEmu config.dirs.data is /var/lib/localemu/state; SaveOrchestrator
	# then writes under <data>/state/_manifest.json → volume path state/state/.
	docker run --rm -v "${VOL}:/data:ro" alpine:3.20 \
		cat /data/state/state/_manifest.json
}

echo "== persistence override (volume ${VOL}, fail=${FAIL_STORE}) =="
write_override "$FAIL_STORE"
"${COMPOSE[@]}" -f "$OVERRIDE" up -d --force-recreate --no-deps localstack >/dev/null
wait_ready

echo "== seed S3 + Secrets + SSM =="
aws_emu s3 mb "s3://${BUCKET}" >/dev/null
printf '%s' "$MARKER" | aws_emu s3 cp - "s3://${BUCKET}/obj" >/dev/null
aws_emu secretsmanager create-secret --name "$SECRET_NAME" --secret-string "{\"v\":\"${MARKER}\"}" >/dev/null
aws_emu ssm put-parameter --name "$SSM_NAME" --type String --value "$MARKER" >/dev/null

CID="$(localstack_cid)"
[[ -n "$CID" ]] || fail "localstack container id missing"

echo "== graceful stop (forced ${FAIL_STORE} save fail) =="
"${COMPOSE[@]}" -f "$OVERRIDE" stop localstack >/dev/null

LOGS="$(docker logs "$CID" 2>&1 || true)"
echo "$LOGS" | grep -q "Failed to save moto backend ssm:" \
	|| fail "missing per-store ERROR for ssm (Forced fail not logged)"
echo "$LOGS" | grep -E -q "will be lost on restart:.*ssm\.moto" \
	|| fail "missing summary ERROR naming ${FAIL_STORE}"

MANIFEST="$(read_manifest)" || fail "could not read _manifest.json from volume"
echo "$MANIFEST" | python3 -c "
import json, sys
m = json.load(sys.stdin)
errs = m.get('errors') or []
names = [e[0] if isinstance(e, (list, tuple)) else e for e in errs]
if '${FAIL_STORE}' not in names:
    sys.exit('manifest errors missing ${FAIL_STORE}: ' + repr(errs))
svcs = set(m.get('services') or [])
if '${FAIL_STORE}' in svcs:
    sys.exit('${FAIL_STORE} still listed under services')
if 's3' not in svcs:
    sys.exit('s3 missing from saved services: ' + repr(sorted(svcs)))
if 'secretsmanager.moto' not in svcs:
    sys.exit('secretsmanager.moto missing from saved services: ' + repr(sorted(svcs)))
print('OK: manifest errors=%r; s3+secrets saved' % (names,))
"

echo "== recreate without fail flag (volume kept) =="
write_override ""
"${COMPOSE[@]}" -f "$OVERRIDE" up -d --force-recreate --no-deps localstack >/dev/null
wait_ready

got="$(aws_emu s3 cp "s3://${BUCKET}/obj" -)" || fail "S3 object missing after recreate"
[[ "$got" == "$MARKER" ]] || fail "S3 body mismatch (got=${got})"

sec="$(aws_emu secretsmanager get-secret-value --secret-id "$SECRET_NAME" --query 'SecretString' --output text)" \
	|| fail "secret missing after recreate"
echo "$sec" | grep -q "$MARKER" || fail "secret value mismatch (${sec})"

if aws_emu ssm get-parameter --name "$SSM_NAME" >/dev/null 2>&1; then
	fail "SSM parameter survived despite ${FAIL_STORE} save failure"
fi

echo "OK: persist-save-fail ${FAIL_STORE} ERROR+manifest; S3+Secrets restored (#843)"
