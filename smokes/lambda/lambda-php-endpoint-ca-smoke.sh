#!/usr/bin/env bash
# Lambda PHP custom-runtime (PackageType=Image on provided.al2023): AWS SDK
# for PHP trusts injected https AWS_ENDPOINT_URL via PHP_INI_SCAN_DIR /
# zz-awsbox-ca.ini (#778 from #771). No CA / php.ini baked into the image.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
KEY="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
SECRET="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
REGISTRY="${AWSBOX_ECR_REGISTRY:-127.0.0.1:${STACKWRANGLER_ECR_HOST_PORT:-${AWSBOX_ECR_HOST_PORT:-5000}}}"
TS="$(date +%s)"
FN="awsbox-lambda-php-ca-${TS}"
ROLE="awsbox-lambda-php-ca-${TS}"
REPO="awsbox-lambda-php-ca-${TS}"
TABLE="awsbox_lambda_php_ca_${TS}"
KEEP="${AWSBOX_LAMBDA_PHP_CA_KEEP:-0}"
BUILD="$(mktemp -d)"
OUT="/tmp/awsbox-lambda-php-ca-${TS}.json"

export AWS_ACCESS_KEY_ID="$KEY"
export AWS_SECRET_ACCESS_KEY="$SECRET"
export AWS_DEFAULT_REGION="$REGION"
export DOCKER_CONFIG="${DOCKER_CONFIG:-$(mktemp -d)}"
unset AWS_PROFILE AWS_SESSION_TOKEN || true

aws() {
	command aws --endpoint-url "$EP" --region "$REGION" "$@"
}

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	aws lambda delete-function --function-name "$FN" >/dev/null 2>&1 || true
	aws iam delete-role-policy --role-name "$ROLE" --policy-name allow-ddb-ecr >/dev/null 2>&1 || true
	aws iam delete-role --role-name "$ROLE" >/dev/null 2>&1 || true
	aws dynamodb delete-table --table-name "$TABLE" >/dev/null 2>&1 || true
	aws ecr delete-repository --repository-name "$REPO" --force >/dev/null 2>&1 || true
	docker rmi "${REGISTRY}/${REPO}:latest" >/dev/null 2>&1 || true
	rm -rf "$BUILD" "$OUT"
	if [[ "${DOCKER_CONFIG:-}" == /tmp/* ]]; then
		rm -rf "$DOCKER_CONFIG"
	fi
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

for _ in $(seq 1 30); do
	code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://${REGISTRY}/v2/" || true)"
	[[ "$code" == "200" || "$code" == "401" ]] && break
	sleep 1
done
[[ "$code" == "200" || "$code" == "401" ]] \
	|| fail "local registry ${REGISTRY} not ready (http ${code:-?})"

# Official PHP CLI + SDK + Runtime API bootstrap only (no CA / php.ini overrides).
cat >"$BUILD/bootstrap.php" <<'EOF'
<?php
declare(strict_types=1);

require '/var/task/vendor/autoload.php';

use Aws\DynamoDb\DynamoDbClient;
use Aws\Exception\AwsException;

$api = getenv('AWS_LAMBDA_RUNTIME_API') ?: '';
if ($api === '') {
	fwrite(STDERR, "FAIL: AWS_LAMBDA_RUNTIME_API missing\n");
	exit(1);
}

function runtime_headers(string $rawHeaders): array
{
	$out = [];
	foreach (explode("\r\n", $rawHeaders) as $line) {
		if ($line === '' || !str_contains($line, ':')) {
			continue;
		}
		[$k, $v] = explode(':', $line, 2);
		$out[strtolower(trim($k))] = trim($v);
	}
	return $out;
}

function handle(array $event): array
{
	$endpoint = getenv('AWS_ENDPOINT_URL') ?: '';
	$scan = getenv('PHP_INI_SCAN_DIR') ?: '';
	$cainfo = (string) ini_get('curl.cainfo');
	$cafile = (string) ini_get('openssl.cafile');
	$out = [
		'endpoint' => $endpoint,
		'phpIniScan' => $scan,
		'curlCainfo' => $cainfo,
		'opensslCafile' => $cafile,
		'phpIniMounted' => is_file('/etc/awsbox/php/zz-awsbox-ca.ini'),
		'bundleMounted' => is_file('/etc/awsbox/certs/ca-bundle.crt'),
	];

	if (!str_starts_with($endpoint, 'https://')) {
		throw new RuntimeException('AWS_ENDPOINT_URL not https: ' . $endpoint);
	}
	if (!str_contains($scan, '/etc/awsbox/php')) {
		throw new RuntimeException('PHP_INI_SCAN_DIR missing /etc/awsbox/php: ' . $scan);
	}
	if (!str_contains($cainfo, 'ca-bundle.crt') || !str_contains($cafile, 'ca-bundle.crt')) {
		throw new RuntimeException(
			'php.ini CA paths unset: curl.cainfo=' . $cainfo . ' openssl.cafile=' . $cafile
		);
	}
	if (!$out['phpIniMounted'] || !$out['bundleMounted']) {
		throw new RuntimeException('CA mounts missing under /etc/awsbox');
	}

	$table = (string) ($event['table'] ?? getenv('PROBE_TABLE') ?: '');
	if ($table === '') {
		throw new RuntimeException('missing table name');
	}

	$client = new DynamoDbClient([
		'version' => 'latest',
		'region' => getenv('AWS_REGION') ?: getenv('AWS_DEFAULT_REGION') ?: 'us-east-1',
		'endpoint' => $endpoint,
	]);

	$result = $client->getItem([
		'TableName' => $table,
		'Key' => ['pk' => ['S' => 'probe']],
	]);
	$val = $result['Item']['payload']['S'] ?? '';
	if ($val !== 'php-ca-ok') {
		throw new RuntimeException('unexpected item: ' . json_encode($result->toArray()));
	}
	$out['ok'] = true;
	$out['payload'] = $val;
	return $out;
}

while (true) {
	$ch = curl_init("http://{$api}/2018-06-01/runtime/invocation/next");
	curl_setopt_array($ch, [
		CURLOPT_RETURNTRANSFER => true,
		CURLOPT_HEADER => true,
	]);
	$raw = curl_exec($ch);
	if ($raw === false) {
		fwrite(STDERR, 'runtime next failed: ' . curl_error($ch) . "\n");
		curl_close($ch);
		usleep(200000);
		continue;
	}
	$headerSize = (int) curl_getinfo($ch, CURLINFO_HEADER_SIZE);
	curl_close($ch);
	$headers = runtime_headers(substr($raw, 0, $headerSize));
	$body = substr($raw, $headerSize);
	$requestId = $headers['lambda-runtime-aws-request-id'] ?? '';
	if ($requestId === '') {
		fwrite(STDERR, "runtime next missing request id\n");
		usleep(200000);
		continue;
	}

	try {
		$event = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
		if (!is_array($event)) {
			$event = [];
		}
		$payload = json_encode(handle($event), JSON_THROW_ON_ERROR);
		$ch = curl_init("http://{$api}/2018-06-01/runtime/invocation/{$requestId}/response");
		curl_setopt_array($ch, [
			CURLOPT_POST => true,
			CURLOPT_POSTFIELDS => $payload,
			CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
			CURLOPT_RETURNTRANSFER => true,
		]);
		curl_exec($ch);
		curl_close($ch);
	} catch (Throwable $e) {
		$err = json_encode([
			'errorMessage' => $e->getMessage(),
			'errorType' => $e instanceof AwsException ? 'AwsException' : get_class($e),
		]);
		$ch = curl_init("http://{$api}/2018-06-01/runtime/invocation/{$requestId}/error");
		curl_setopt_array($ch, [
			CURLOPT_POST => true,
			CURLOPT_POSTFIELDS => $err,
			CURLOPT_HTTPHEADER => [
				'Content-Type: application/json',
				'Lambda-Runtime-Function-Error-Type: Unhandled',
			],
			CURLOPT_RETURNTRANSFER => true,
		]);
		curl_exec($ch);
		curl_close($ch);
	}
}
EOF

# LocalEmu replaces image ENTRYPOINT with RAPID (/var/rapid/init). The
# provided.al2023 layout keeps /var/runtime/bootstrap as the custom-runtime
# process Rapid launches — a plain php:cli ENTRYPOINT never becomes READY.
cat >"$BUILD/bootstrap" <<'EOF'
#!/bin/sh
exec php /var/task/bootstrap.php
EOF
chmod +x "$BUILD/bootstrap"

cat >"$BUILD/Dockerfile" <<'EOF'
FROM public.ecr.aws/lambda/provided:al2023
RUN microdnf install -y php8.2-cli php8.2-common php8.2-mbstring php8.2-xml php8.2-process unzip \
	&& microdnf clean all \
	&& curl -sS https://getcomposer.org/installer | php -- --install-dir=/usr/local/bin --filename=composer
WORKDIR /var/task
RUN composer require aws/aws-sdk-php:^3.300 --no-interaction
COPY bootstrap.php /var/task/bootstrap.php
COPY bootstrap /var/runtime/bootstrap
RUN chmod 755 /var/runtime/bootstrap
EOF

aws ecr create-repository --repository-name "$REPO" >/dev/null
URI="$(aws ecr describe-repositories --repository-names "$REPO" --query 'repositories[0].repositoryUri' --output text)"
echo "URI=${URI}"
echo "$URI" | grep -qE '^[0-9]+\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com/' \
	|| fail "repositoryUri is not an ECR hostname: ${URI}"

PASS="$(aws ecr get-login-password)"
[[ -n "$PASS" ]] || fail "get-login-password empty"
echo "$PASS" | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null 2>&1

echo "Building PHP Lambda image ${REGISTRY}/${REPO}:latest…"
docker build -t "${REGISTRY}/${REPO}:latest" "$BUILD"
docker push "${REGISTRY}/${REPO}:latest" >/dev/null
echo "OK: pushed ${REGISTRY}/${REPO}:latest"

DESCRIBED=""
for _ in $(seq 1 30); do
	DESCRIBED="$(aws ecr describe-images --repository-name "$REPO" --query 'imageDetails[].imageTags[]' --output text 2>/dev/null || true)"
	echo "$DESCRIBED" | grep -qw latest && break
	sleep 1
done
echo "$DESCRIBED" | grep -qw latest || fail "describe-images missing tag latest (${DESCRIBED:-empty})"

TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam create-role --role-name "$ROLE" --assume-role-policy-document "$TRUST" >/dev/null
ROLE_ARN="$(aws iam get-role --role-name "$ROLE" --query 'Role.Arn' --output text)"
aws iam put-role-policy --role-name "$ROLE" --policy-name allow-ddb-ecr --policy-document "$(TABLE="$TABLE" REGION="$REGION" python3 -c '
import json, os
t, r = os.environ["TABLE"], os.environ["REGION"]
print(json.dumps({
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["dynamodb:GetItem"],
      "Resource": f"arn:aws:dynamodb:{r}:*:table/{t}",
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:BatchGetImage",
        "ecr:GetDownloadUrlForLayer",
        "ecr:BatchCheckLayerAvailability",
      ],
      "Resource": "*",
    },
  ],
}))
')" >/dev/null

aws dynamodb create-table \
	--table-name "$TABLE" \
	--attribute-definitions AttributeName=pk,AttributeType=S \
	--key-schema AttributeName=pk,KeyType=HASH \
	--billing-mode PAY_PER_REQUEST >/dev/null

st=""
for _ in $(seq 1 30); do
	st="$(aws dynamodb describe-table --table-name "$TABLE" --query 'Table.TableStatus' --output text 2>/dev/null || true)"
	[[ "$st" == "ACTIVE" ]] && break
	sleep 1
done
[[ "$st" == "ACTIVE" ]] || fail "table not ACTIVE"

aws dynamodb put-item \
	--table-name "$TABLE" \
	--item '{"pk":{"S":"probe"},"payload":{"S":"php-ca-ok"}}' >/dev/null

# Keep the local tag so cold start can use the already-built layers (image
# is still pullable from ECR for PackageType=Image).

aws lambda create-function \
	--function-name "$FN" \
	--package-type Image \
	--code "ImageUri=${URI}:latest" \
	--role "$ROLE_ARN" \
	--timeout 60 \
	--memory-size 512 \
	>/dev/null

echo "waiting for ${FN} Active…"
state=""
for _ in $(seq 1 90); do
	state="$(aws lambda get-function --function-name "$FN" \
		--query 'Configuration.State' --output text 2>/dev/null || echo Pending)"
	[[ "$state" == "Active" ]] && break
	sleep 2
done
[[ "$state" == "Active" ]] || fail "function never Active (state=${state})"

PAYLOAD="$(TABLE="$TABLE" python3 -c 'import json,os; print(json.dumps({"table":os.environ["TABLE"]}))')"
INVOKE_META="$(
	aws lambda invoke \
		--function-name "$FN" \
		--cli-binary-format raw-in-base64-out \
		--payload "$PAYLOAD" \
		"$OUT" \
		--output json
)"
STATUS="$(echo "$INVOKE_META" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("StatusCode",""))')"
FN_ERR="$(echo "$INVOKE_META" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("FunctionError") or "")')"
BODY="$(cat "$OUT")"
echo "InvokeMeta=${INVOKE_META}"
echo "InvokeBody=${BODY}"

[[ "$STATUS" == "200" && -z "$FN_ERR" ]] \
	|| fail "invoke StatusCode=${STATUS} FunctionError=${FN_ERR} body=${BODY}"
BODY="$BODY" python3 - <<'PY' || fail "invoke body assertions failed: $BODY"
import json, os, sys
b = json.loads(os.environ["BODY"])
assert b.get("ok") is True, b
assert b.get("payload") == "php-ca-ok", b
assert str(b.get("endpoint", "")).startswith("https://"), b
assert "/etc/awsbox/php" in str(b.get("phpIniScan", "")), b
assert b.get("phpIniMounted") is True, b
assert "ca-bundle.crt" in str(b.get("curlCainfo", "")), b
print("assert-ok")
PY

echo "OK: lambda php endpoint CA (#778)"
