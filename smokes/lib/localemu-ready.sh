# LocalEmu readiness after a container recreate. Source from smokes / bin/parity.
#
#   source "$ROOT/smokes/lib/localemu-ready.sh"
#   localemu_wait_ready "$EMU" 180 || exit 1
#
# Same health endpoints as bin/stackwrangler-wait-healthy.sh, but stricter: right
# after `compose up --force-recreate` the port can answer once and then refuse,
# so require init READY, signed STS/IAM/EC2 calls, and several consecutive
# passes before calling it ready.

localemu_health_ok() {
	local ep="${1:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
	local body
	body="$(curl -sf --max-time 2 "${ep}/_localemu/health" 2>/dev/null \
		|| curl -sf --max-time 2 "${ep}/_localstack/health" 2>/dev/null || true)"
	[[ "$body" == *'"services"'* ]]
}

localemu_init_ready() {
	local ep="$1" code body
	body="$(curl -s --max-time 2 -w '\n%{http_code}' "${ep}/_localemu/init/ready" 2>/dev/null || true)"
	code="${body##*$'\n'}"
	# Older images without the init endpoint: health + signed calls decide.
	[[ "$code" == "404" ]] && return 0
	[[ "$code" == "200" && "$body" == *'"completed": true'* ]]
}

localemu_signed_ok() {
	local ep="$1"
	local region="${AWS_DEFAULT_REGION:-${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}}"
	local -a cli=(env
		AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}}"
		AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}}"
		AWS_EC2_METADATA_DISABLED=true AWS_MAX_ATTEMPTS=1
		aws --endpoint-url "$ep" --region "$region" --cli-connect-timeout 3 --cli-read-timeout 15)
	"${cli[@]}" sts get-caller-identity >/dev/null 2>&1 \
		&& "${cli[@]}" iam list-roles --max-items 1 >/dev/null 2>&1 \
		&& "${cli[@]}" ec2 describe-vpcs --max-results 5 >/dev/null 2>&1
}

# localemu_wait_ready [endpoint] [timeout_s] [consecutive_passes]
localemu_wait_ready() {
	local ep="${1:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
	local timeout="${2:-180}" need="${3:-3}"
	local start=$SECONDS streak=0 last=""
	while ((SECONDS - start < timeout)); do
		if ! localemu_health_ok "$ep"; then
			last="health"
		elif ! localemu_init_ready "$ep"; then
			last="init"
		elif ! localemu_signed_ok "$ep"; then
			last="signed sts/iam/ec2"
		else
			streak=$((streak + 1))
			if ((streak >= need)); then
				return 0
			fi
			sleep 1
			continue
		fi
		streak=0
		sleep 2
	done
	echo "FAIL: LocalEmu not ready at ${ep} after ${timeout}s (last failing probe: ${last:-none})" >&2
	return 1
}
