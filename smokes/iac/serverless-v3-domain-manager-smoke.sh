#!/usr/bin/env bash
# serverless-domain-manager against LocalEmu (#329): `serverless deploy --stage local` creates the
# API Gateway custom domain + base-path mapping, then curl via Host header + base path.
#
# Runs as an assumed deploy role, not admin keys. Its policy is narrowed where the services
# support it: iam only on role/awsbox-dm-* (specific actions), s3 only on the deploy bucket.
# cloudformation:*, apigateway:*, lambda:* and logs:* stay on Resource "*" (Serverless + the plugin
# touch many ARNs; logs:DescribeLogGroups has no resource-level scoping), plus acm read-only
# and ecr:DescribeRepositories (Serverless v3 `remove`).
# Happy: deploy → domain + mapping exist → Host + base path → 200, other base path / host → 403,
#        remove → mapping + domain gone (autoDomain), stack deleted.
# Authz: as that role, iam:CreateRole outside role/awsbox-dm-* is AccessDenied.
# Sad:   no ACM certificate for the domain → deploy fails with the plugin's
#        "Could not find an in-date certificate" error, no "Service deployed", no domain.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EX="$ROOT/examples/serverless-v3-rest/slices/domain-manager"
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
SERVICE="awsbox-dm-${TS}"
STACK="${SERVICE}-${STAGE}"
DOMAIN="dm-${TS}.example.test"
SAD_DOMAIN="nocert-${TS}.example.test"
BASE_PATH="v1"
DEPLOY_BUCKET="awsbox-dm-deploy-${TS}"
ROLE="awsbox-dm-deploy-${TS}"
OUT="$ROOT/.awsbox/serverless-v3-domain-manager-${TS}"
KEEP="${AWSBOX_SLS_V3_KEEP:-0}"
SLS_TIMEOUT_SECS="${AWSBOX_SLS_TIMEOUT_SECS:-180}"
ROLE_CREATED=0
CERT_ARN=""
FAILS=0

export CI=1
export SLS_TELEMETRY_DISABLED=1
export SLS_INTERACTIVE_SETUP_ENABLE=0

# Admin keys only for fixtures (role, cert, bucket) and read-back; serverless runs as the role.
aws() {
	AWS_ACCESS_KEY_ID="$KEY" AWS_SECRET_ACCESS_KEY="$SECRET" AWS_SESSION_TOKEN= \
		command aws --endpoint-url "$EP" --region "$REGION" "$@"
}

check() {
	local label="$1" want="$2" got="$3"
	if [[ "$want" == "$got" ]]; then
		echo "ok   ${label}"
	else
		echo "FAIL ${label}: want '${want}' got '${got}'" >&2
		FAILS=$((FAILS + 1))
	fi
}

# Serverless as the assumed deploy role. AWS_ENDPOINT_URL covers SDK v3 (domain-manager),
# serverless-localstack covers SDK v2 (Serverless core).
sls_run() {
	local marker="$1" log="$2"
	shift 2
	local rc=0
	set +e
	(
		cd "$EX"
		export AWS_ACCESS_KEY_ID="$SESSION_KEY" AWS_SECRET_ACCESS_KEY="$SESSION_SECRET" AWS_SESSION_TOKEN="$SESSION_TOKEN"
		export AWS_DEFAULT_REGION="$REGION" AWS_REGION="$REGION" AWS_ENDPOINT_URL="$EP"
		unset AWS_PROFILE
		timeout --signal=KILL "$SLS_TIMEOUT_SECS" stdbuf -oL -eL npx serverless "$@" --stage "$STAGE"
	) >"$log" 2>&1
	rc=$?
	set -e
	sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log" | tr -d '\r' | grep -v '^[[:space:]]*$' || true
	[[ -z "$marker" ]] && return "$rc"
	grep -qiE "$marker" "$log"
}

cleanup() {
	set +e
	if [[ "$KEEP" == "1" ]]; then
		echo "KEEP=1 — left ${STACK}, ${DOMAIN}, role ${ROLE} (${OUT})"
		return 0
	fi
	if [[ -n "${SESSION_KEY:-}" ]]; then
		export AWSBOX_SLSE_DM_SERVICE="$SERVICE" AWSBOX_SLSE_DM_DEPLOY_BUCKET="$DEPLOY_BUCKET" \
			AWSBOX_SLSE_DM_DOMAIN="$DOMAIN" AWSBOX_SLSE_DM_BASE_PATH="$BASE_PATH"
		timeout --signal=KILL 120 bash -c '
			cd "$1"
			export AWS_ACCESS_KEY_ID="$2" AWS_SECRET_ACCESS_KEY="$3" AWS_SESSION_TOKEN="$4"
			export AWS_DEFAULT_REGION="$5" AWS_REGION="$5" AWS_ENDPOINT_URL="$6"
			npx serverless remove --stage '"$STAGE"'
		' _ "$EX" "$SESSION_KEY" "$SESSION_SECRET" "$SESSION_TOKEN" "$REGION" "$EP" \
			>>"$OUT/remove-cleanup.log" 2>&1
	fi
	aws cloudformation delete-stack --stack-name "$STACK" >/dev/null 2>&1
	aws cloudformation delete-stack --stack-name "awsbox-dm-sad-${TS}-${STAGE}" >/dev/null 2>&1
	aws apigateway delete-base-path-mapping --domain-name "$DOMAIN" --base-path "$BASE_PATH" >/dev/null 2>&1
	aws apigateway delete-domain-name --domain-name "$DOMAIN" >/dev/null 2>&1
	[[ -n "$CERT_ARN" ]] && aws acm delete-certificate --certificate-arn "$CERT_ARN" >/dev/null 2>&1
	aws s3 rb "s3://${DEPLOY_BUCKET}" --force >/dev/null 2>&1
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

if [[ ! -d "$EX/node_modules/serverless-domain-manager" ]]; then
	(cd "$EX" && npm install --no-fund --no-audit)
fi

ACCT="$(aws sts get-caller-identity --query Account --output text)"
ROLE_ARN="arn:aws:iam::${ACCT}:role/${ROLE}"

python3 - "$OUT" "$ACCT" "$DEPLOY_BUCKET" <<'PY'
import json, sys
out, acct, bucket = sys.argv[1], sys.argv[2], sys.argv[3]
json.dump({
    "Version": "2012-10-17",
    "Statement": [{"Effect": "Allow", "Principal": {"AWS": f"arn:aws:iam::{acct}:root"}, "Action": "sts:AssumeRole"}],
}, open(f"{out}/trust.json", "w"))
json.dump({
    "Version": "2012-10-17",
    "Statement": [
        {
            "Effect": "Allow",
            "Action": ["cloudformation:*", "apigateway:*", "lambda:*", "logs:*", "ecr:DescribeRepositories"],
            "Resource": "*",
        },
        {
            "Effect": "Allow",
            "Action": [
                "iam:CreateRole", "iam:DeleteRole", "iam:GetRole", "iam:PassRole", "iam:TagRole", "iam:UntagRole",
                "iam:PutRolePolicy", "iam:GetRolePolicy", "iam:DeleteRolePolicy", "iam:ListRolePolicies",
                "iam:ListAttachedRolePolicies", "iam:AttachRolePolicy", "iam:DetachRolePolicy",
            ],
            "Resource": f"arn:aws:iam::{acct}:role/awsbox-dm-*",
        },
        {
            "Effect": "Allow",
            "Action": "s3:*",
            "Resource": [f"arn:aws:s3:::{bucket}", f"arn:aws:s3:::{bucket}/*"],
        },
        {"Effect": "Allow", "Action": ["acm:ListCertificates", "acm:DescribeCertificate", "acm:GetCertificate"], "Resource": "*"},
    ],
}, open(f"{out}/policy.json", "w"))
PY
aws iam create-role --role-name "$ROLE" --assume-role-policy-document "file://${OUT}/trust.json" >/dev/null
ROLE_CREATED=1
aws iam put-role-policy --role-name "$ROLE" --policy-name deploy --policy-document "file://${OUT}/policy.json"

read -r SESSION_KEY SESSION_SECRET SESSION_TOKEN < <(
	aws sts assume-role --role-arn "$ROLE_ARN" --role-session-name dm-smoke \
		--query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text
)
[[ -n "$SESSION_KEY" ]] || {
	echo "error: assume-role failed for ${ROLE_ARN}" >&2
	exit 1
}

aws s3 mb "s3://${DEPLOY_BUCKET}" >/dev/null
CERT_ARN="$(aws acm request-certificate --domain-name "$DOMAIN" --query CertificateArn --output text)"
export AWSBOX_SLSE_DM_SERVICE="$SERVICE" AWSBOX_SLSE_DM_DEPLOY_BUCKET="$DEPLOY_BUCKET" \
	AWSBOX_SLSE_DM_DOMAIN="$DOMAIN" AWSBOX_SLSE_DM_BASE_PATH="$BASE_PATH"

echo "==> authz: the deploy role cannot create an IAM role outside role/awsbox-dm-*"
if AWS_ACCESS_KEY_ID="$SESSION_KEY" AWS_SECRET_ACCESS_KEY="$SESSION_SECRET" AWS_SESSION_TOKEN="$SESSION_TOKEN" \
	command aws --endpoint-url "$EP" --region "$REGION" iam create-role --role-name "outside-${TS}" \
	--assume-role-policy-document "file://${OUT}/trust.json" >"$OUT/outside.log" 2>&1; then
	echo "FAIL deploy role created role/outside-${TS}" >&2
	aws iam delete-role --role-name "outside-${TS}" >/dev/null 2>&1 || true
	FAILS=$((FAILS + 1))
elif grep -q 'AccessDenied\|not authorized' "$OUT/outside.log"; then
	echo "ok   iam:CreateRole outside the role prefix denied as the deploy role"
else
	echo "FAIL expected AccessDenied for outside role" >&2
	cat "$OUT/outside.log" >&2
	FAILS=$((FAILS + 1))
fi

echo "==> sad: no ACM certificate for ${SAD_DOMAIN} → deploy fails, no domain"
if AWSBOX_SLSE_DM_SERVICE="awsbox-dm-sad-${TS}" AWSBOX_SLSE_DM_DOMAIN="$SAD_DOMAIN" \
	sls_run 'Service deployed' "$OUT/sad-deploy.log" deploy; then
	echo "FAIL sad deploy without a certificate reported Service deployed" >&2
	FAILS=$((FAILS + 1))
else
	echo "ok   sad deploy without a certificate did not report Service deployed"
fi
if grep -q "Could not find an in-date certificate for '${SAD_DOMAIN}'" "$OUT/sad-deploy.log"; then
	echo "ok   sad failure is the plugin's missing-certificate error"
else
	echo "FAIL sad deploy failed for another reason (expected 'Could not find an in-date certificate for ${SAD_DOMAIN}')" >&2
	FAILS=$((FAILS + 1))
fi
if aws apigateway get-domain-name --domain-name "$SAD_DOMAIN" >/dev/null 2>&1; then
	echo "FAIL sad domain ${SAD_DOMAIN} exists" >&2
	FAILS=$((FAILS + 1))
else
	echo "ok   sad domain ${SAD_DOMAIN} was not created"
fi
aws cloudformation delete-stack --stack-name "awsbox-dm-sad-${TS}-${STAGE}" >/dev/null 2>&1 || true

echo "==> serverless deploy as ${ROLE_ARN}"
sls_run 'Service deployed' "$OUT/deploy.log" deploy --verbose || {
	echo "error: serverless did not report 'Service deployed'" >&2
	exit 1
}
grep -qiE "domain|mapping" "$OUT/deploy.log" || echo "note: deploy log has no domain-manager lines"

API_ID="$(aws cloudformation describe-stack-resources --stack-name "$STACK" \
	--query "StackResources[?LogicalResourceId=='ApiGatewayRestApi'].PhysicalResourceId" --output text)"
[[ -n "$API_ID" && "$API_ID" != "None" ]] || {
	echo "error: no RestApi in stack ${STACK}" >&2
	exit 1
}

check "domain created by the plugin" "$DOMAIN" \
	"$(aws apigateway get-domain-name --domain-name "$DOMAIN" --query domainName --output text 2>/dev/null || true)"
check "base-path mapping rest api" "$API_ID" \
	"$(aws apigateway get-base-path-mapping --domain-name "$DOMAIN" --base-path "$BASE_PATH" --query restApiId --output text 2>/dev/null || true)"
check "base-path mapping stage" "$STAGE" \
	"$(aws apigateway get-base-path-mapping --domain-name "$DOMAIN" --base-path "$BASE_PATH" --query stage --output text 2>/dev/null || true)"

code="$(curl -s -o "$OUT/hello.json" -w '%{http_code}' -H "Host: ${DOMAIN}" "${EP}/${BASE_PATH}/hello")"
check "Host + /${BASE_PATH}/hello" 200 "$code"
check "handler saw the stripped path" 'true' "$(python3 -c "import json;print(str(json.load(open('$OUT/hello.json')).get('ok')).lower())" 2>/dev/null || echo bad)"
code="$(curl -s -o /dev/null -w '%{http_code}' -H "Host: ${DOMAIN}" "${EP}/other/hello")"
check "unmapped base path /other" 403 "$code"
code="$(curl -s -o /dev/null -w '%{http_code}' -H "Host: unknown-${TS}.example.test" "${EP}/${BASE_PATH}/hello")"
check "unknown host with the mapped base path" 403 "$code"

echo "==> serverless remove (mapping goes with the stack)"
sls_run 'successfully removed' "$OUT/remove.log" remove --verbose || {
	echo "error: serverless remove did not complete" >&2
	FAILS=$((FAILS + 1))
}
if aws apigateway get-base-path-mapping --domain-name "$DOMAIN" --base-path "$BASE_PATH" >/dev/null 2>&1; then
	echo "FAIL base-path mapping still present after remove" >&2
	FAILS=$((FAILS + 1))
else
	echo "ok   base-path mapping removed"
fi

if aws apigateway get-domain-name --domain-name "$DOMAIN" >/dev/null 2>&1; then
	echo "FAIL domain still present after remove (autoDomain deletes it with the last mapping)" >&2
	FAILS=$((FAILS + 1))
else
	echo "ok   domain removed"
fi
if aws cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1; then
	st="$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text)"
	check "stack deleted" DELETE_COMPLETE "$st"
fi

if [[ "$FAILS" -ne 0 ]]; then
	echo "FAIL: ${FAILS} check(s) failed" >&2
	exit 1
fi
echo "OK: serverless-domain-manager (domain + base-path mapping via deploy, Host + base path, remove)"
