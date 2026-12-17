#!/usr/bin/env bash
# Serverless v3 against LocalEmu via `stackwrangler sls3` without editing serverless.yml (#344).
#
# Happy: as an assumed deploy role (not admin keys), deploy → /public/health → remove for
#   (a) the fixture as-is (serverless-localstack + host/edgePort in serverless.yml), and
#   (b) a copy with the plugin removed — only AWS_ENDPOINT_URL, which SDK v2 would ignore.
# Identity is proven server-side: LocalEmu's API call log must show CloudFormation CreateStack
# issued by assumed-role/<role>, not the admin user.
# Also asserts: the preload announces itself in the deploy log, deep `aws-sdk/clients/*`
# imports get the endpoint, and a repo path containing spaces works.
# Sad: an unreachable endpoint fails before Serverless runs (no fallback to real AWS).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EX="$ROOT/examples/serverless-v3-rest"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${STACKWRANGLER_IAM_ENDPOINT:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
KEY="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
SECRET="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
TS="$(date +%s)"
STAGE="local"
ROLE="awsbox-sls3-deploy-${TS}"
OUT="$ROOT/.awsbox/serverless-v3-endpoint-${TS}"
KEEP="${AWSBOX_SLS_V3_KEEP:-0}"
SLS_TIMEOUT_SECS="${AWSBOX_SLS_TIMEOUT_SECS:-180}"
ROLE_CREATED=0
declare -a CLEANUP_VARIANTS=()

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="$REGION"
export AWS_ENDPOINT_URL="$EP"
export CI=1

aws() {
	command aws --endpoint-url "$EP" --region "$REGION" "$@"
}

sls_run() {
	local dir="$1" marker="$2" log="$3"
	shift 3
	local rc=0
	set +e
	timeout --signal=KILL "$SLS_TIMEOUT_SECS" stdbuf -oL -eL \
		"$ROOT/bin/stackwrangler" sls3 --cwd "$dir" --role-arn "$ROLE_ARN" --session-name sls3-smoke -- \
		"$@" --stage "$STAGE" >"$log" 2>&1
	rc=$?
	set -e
	sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log" | tr -d '\r' | grep -v '^[[:space:]]*$' || true
	if grep -qiE "$marker" "$log"; then
		return 0
	fi
	echo "error: serverless did not report '${marker}' (exit ${rc})" >&2
	return 1
}

# CreateStack callers recorded by LocalEmu must all be the assumed deploy role session.
assert_created_as_role() {
	local label="$1"
	curl -sf "${EP}/_awsl/calls?action=cloudformation:CreateStack&limit=100" | python3 -c '
import json, sys
role, label = sys.argv[1], sys.argv[2]
calls = json.load(sys.stdin)["calls"]
if not calls:
    sys.exit(f"error: [{label}] no CloudFormation CreateStack recorded by LocalEmu")
bad = [c["caller"] for c in calls if f"assumed-role/{role}/" not in c["caller"]]
if bad:
    sys.exit(f"error: [{label}] CreateStack not issued by the deploy role: {bad}")
first = calls[0]["caller"]
print(f"ok   [{label}] LocalEmu call log: CreateStack by {first}")
' "$ROLE" "$label"
}

cleanup() {
	set +e
	if [[ "$KEEP" == "1" ]]; then
		echo "KEEP=1 — left stacks/role under ${OUT}"
		return 0
	fi
	local v dir svc suffix bucket
	for v in "${CLEANUP_VARIANTS[@]:-}"; do
		[[ -n "$v" ]] || continue
		IFS='|' read -r dir svc suffix bucket <<<"$v"
		(
			export AWSBOX_SLSE_SERVICE="$svc" AWSBOX_SLSE_SUFFIX="$suffix" AWSBOX_SLSE_DEPLOY_BUCKET="$bucket"
			timeout --signal=KILL 120 "$ROOT/bin/stackwrangler" sls3 --cwd "$dir" -- remove --stage "$STAGE" \
				>>"$OUT/remove-cleanup.log" 2>&1
		)
		aws cloudformation delete-stack --stack-name "${svc}-${STAGE}" >/dev/null 2>&1
		aws s3 rb "s3://${bucket}" --force >/dev/null 2>&1
		aws ssm delete-parameter --name "/demo/rest/${suffix}/app-name" >/dev/null 2>&1
	done
	if [[ "$ROLE_CREATED" == "1" ]]; then
		aws iam delete-role-policy --role-name "$ROLE" --policy-name deploy >/dev/null 2>&1
		aws iam delete-role --role-name "$ROLE" >/dev/null 2>&1
	fi
	rm -rf "$OUT"
}
trap cleanup EXIT

mkdir -p "$OUT"

if ! aws sts get-caller-identity >/dev/null 2>&1; then
	echo "error: LocalEmu not reachable at ${EP} (./bin/stackwrangler up)" >&2
	exit 1
fi

if [[ ! -d "$EX/node_modules/serverless" ]]; then
	(cd "$EX" && npm install --no-fund --no-audit)
fi

ACCT="$(aws sts get-caller-identity --query Account --output text)"
ROLE_ARN="arn:aws:iam::${ACCT}:role/${ROLE}"

python3 - "$OUT" "$ACCT" <<'PY'
import json, sys
out, acct = sys.argv[1], sys.argv[2]
json.dump({
    "Version": "2012-10-17",
    "Statement": [{"Effect": "Allow", "Principal": {"AWS": f"arn:aws:iam::{acct}:root"}, "Action": "sts:AssumeRole"}],
}, open(f"{out}/trust.json", "w"))
json.dump({
    "Version": "2012-10-17",
    "Statement": [{"Effect": "Allow", "Action": "*", "Resource": "*"}],
}, open(f"{out}/policy.json", "w"))
PY
aws iam create-role --role-name "$ROLE" --assume-role-policy-document "file://${OUT}/trust.json" >/dev/null
ROLE_CREATED=1
aws iam put-role-policy --role-name "$ROLE" --policy-name deploy --policy-document "file://${OUT}/policy.json"

# Variant without serverless-localstack: nothing but AWS_ENDPOINT_URL points SDK v2 at LocalEmu.
NOPLUGIN="$OUT/noplugin"
mkdir -p "$NOPLUGIN"
tar -C "$EX" --exclude=node_modules --exclude=slices -cf - . | tar -C "$NOPLUGIN" -xf -
sed -i '/^[[:space:]]*- serverless-localstack$/d' "$NOPLUGIN/serverless.yml"
! grep -qE '^[[:space:]]*- serverless-localstack' "$NOPLUGIN/serverless.yml"
ln -s "$EX/node_modules" "$NOPLUGIN/node_modules"

run_variant() {
	local label="$1" dir="$2" tag="$3"
	local svc="awsbox-rest-${tag}-${TS}" suffix="${tag}-${TS}" bucket="awsbox-sls3-${tag}-${TS}"
	local stack="${svc}-${STAGE}" api base code

	export AWSBOX_SLSE_SERVICE="$svc" AWSBOX_SLSE_SUFFIX="$suffix" AWSBOX_SLSE_DEPLOY_BUCKET="$bucket"
	CLEANUP_VARIANTS+=("${dir}|${svc}|${suffix}|${bucket}")
	aws s3 mb "s3://${bucket}" >/dev/null
	aws ssm put-parameter --name "/demo/rest/${suffix}/app-name" --type String \
		--value "sls3-${tag}" --overwrite >/dev/null

	curl -sf -X DELETE "${EP}/_awsl/calls" >/dev/null
	echo "==> [${label}] sls3 deploy as ${ROLE_ARN}"
	sls_run "$dir" 'Service deployed' "$OUT/${tag}-deploy.log" deploy --verbose
	grep -qF "sls3 preload active: endpoint=${EP}" "$OUT/${tag}-deploy.log" || {
		echo "error: [${label}] deploy log missing the sls3 preload marker" >&2
		return 1
	}
	assert_created_as_role "$label"

	api="$(aws cloudformation describe-stack-resources --stack-name "$stack" \
		--query "StackResources[?LogicalResourceId=='ApiGatewayRestApi'].PhysicalResourceId" --output text)"
	[[ -n "$api" && "$api" != "None" ]] || {
		echo "error: [${label}] no RestApi in stack ${stack}" >&2
		return 1
	}
	base="${EP}/restapis/${api}/${STAGE}/_user_request_"
	code="$(curl -s -o "$OUT/${tag}-health.json" -w '%{http_code}' "${base}/public/health")"
	[[ "$code" == "200" ]] || {
		echo "error: [${label}] /public/health got ${code}" >&2
		return 1
	}
	grep -q "sls3-${tag}" "$OUT/${tag}-health.json" || {
		echo "error: [${label}] health body missing app name sls3-${tag}" >&2
		cat "$OUT/${tag}-health.json" >&2
		return 1
	}
	echo "ok   [${label}] deployed + /public/health"

	echo "==> [${label}] sls3 remove"
	sls_run "$dir" 'Service removed|Stack removal finished|Removing|removing' "$OUT/${tag}-remove.log" remove --verbose
	if aws cloudformation describe-stacks --stack-name "$stack" >/dev/null 2>&1; then
		[[ "$(aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].StackStatus' --output text)" == "DELETE_COMPLETE" ]] || {
			echo "error: [${label}] stack ${stack} not removed" >&2
			return 1
		}
	fi
	echo "ok   [${label}] removed"
}

run_variant "no plugin, AWS_ENDPOINT_URL only" "$NOPLUGIN" np
run_variant "unmodified fixture (serverless-localstack host/edgePort)" "$EX" fx

echo "==> deep aws-sdk/clients/* import honours the endpoint (preload on, off)"
deep_probe() {
	(cd "$EX" && env "$@" node -e '
const S3 = require("aws-sdk/clients/s3");
const c = new S3({ region: "us-east-1" });
console.log(c.endpoint.href + " pathStyle=" + c.config.s3ForcePathStyle);
' 2>/dev/null)
}
deep_on="$(deep_probe AWS_ENDPOINT_URL="$EP" NODE_OPTIONS="--require \"${ROOT}/tools/sls-v3-endpoint/preload.js\"")"
[[ "$deep_on" == "${EP%/}/ pathStyle=true" ]] || {
	echo "error: deep import not redirected, got: ${deep_on}" >&2
	exit 1
}
deep_off="$(deep_probe AWS_ENDPOINT_URL="$EP")"
[[ "$deep_off" == "https://s3.amazonaws.com/ pathStyle=false" ]] || {
	echo "error: control (no preload) unexpectedly redirected: ${deep_off}" >&2
	exit 1
}
echo "ok   deep import → ${deep_on} (control without preload: ${deep_off})"

echo "==> repo path with spaces"
SPACED="$OUT/repo with spaces"
ln -s "$ROOT" "$SPACED"
"$SPACED/bin/stackwrangler" sls3 --cwd "$NOPLUGIN" -- --version >"$OUT/spaces.log" 2>&1 || {
	cat "$OUT/spaces.log" >&2
	echo "error: sls3 failed from a path containing spaces" >&2
	exit 1
}
grep -qF "sls3 preload active: endpoint=${EP}" "$OUT/spaces.log" || {
	echo "error: preload marker missing when run from a spaced path" >&2
	exit 1
}
echo "ok   sls3 from a path with spaces"

echo "==> sad: unreachable endpoint fails before Serverless runs"
if AWS_ENDPOINT_URL="http://127.0.0.1:1" \
	"$ROOT/bin/stackwrangler" sls3 --cwd "$NOPLUGIN" -- --version >"$OUT/sad-endpoint.log" 2>&1; then
	echo "error: sls3 succeeded with an unreachable endpoint" >&2
	exit 1
fi
grep -q 'sls3 endpoint not reachable' "$OUT/sad-endpoint.log" || {
	cat "$OUT/sad-endpoint.log" >&2
	echo "error: expected a fail-closed refusal for an unreachable endpoint" >&2
	exit 1
}
echo "ok   unreachable endpoint refused"

echo "OK: serverless v3 endpoint override (sls3, no serverless.yml edits)"
