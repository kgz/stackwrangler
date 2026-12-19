# LocalEmu readiness after a container recreate. Source from smokes / bin/parity.
#
#   source "$ROOT/smokes/lib/localemu-ready.sh"
#   localemu_wait_ready "$EMU" 180 || exit 1
#
# Same health endpoints as bin/stackwrangler-wait-healthy.sh, but stricter: right
# after `compose up --force-recreate` the port can answer once and then refuse,
# so require init READY, signed STS/IAM/EC2 calls, and several consecutive
# passes before calling it ready.

_LOCALEMU_READY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Seconds left before deadline (absolute $SECONDS), capped at $2.
_localemu_budget() {
	local left=$(($1 - SECONDS))
	((left > $2)) && left=$2
	echo "$left"
}

localemu_health_ok() {
	local ep="${1:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
	local t="${2:-2}" body
	((t < 1)) && return 1
	body="$(curl -sf --max-time "$t" "${ep}/_localemu/health" 2>/dev/null \
		|| curl -sf --max-time "$t" "${ep}/_localstack/health" 2>/dev/null || true)"
	[[ "$body" == *'"services"'* ]]
}

localemu_init_ready() {
	local ep="$1" t="${2:-2}" code body
	((t < 1)) && return 1
	body="$(curl -s --max-time "$t" -w '\n%{http_code}' "${ep}/_localemu/init/ready" 2>/dev/null || true)"
	code="${body##*$'\n'}"
	# Older images without the init endpoint: health + signed calls decide.
	[[ "$code" == "404" ]] && return 0
	[[ "$code" == "200" && "$body" == *'"completed": true'* ]]
}

# Prints "<call>: <last stderr line>" and fails when a signed call fails.
# Runs in a subshell with local-emu-env so only the emulator's local keys are
# ever signed, never ambient/real credentials. Exit 2 = refused (fatal, do not
# retry); exit 1 = call failed (retry).
localemu_signed_ok() {
	local ep="$1" deadline="${2:-$((SECONDS + 30))}" extra="${3:-}"
	local base="${LOCALEMU_READY_BASE_CALLS:-sts get-caller-identity;iam list-roles --max-items 1;ec2 describe-vpcs --max-results 5}"
	local -a calls=() more=()
	local c
	IFS=';' read -r -a more <<<"${base}${extra:+;${extra}}"
	for c in "${more[@]}"; do
		[[ -n "${c// /}" ]] && calls+=("$c")
	done
	(
		ROOT="$_LOCALEMU_READY_ROOT"
		# shellcheck disable=SC1091
		[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
		unset STACKWRANGLER_ALLOW_REAL_AWS AWSBOX_ALLOW_REAL_AWS
		unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
		unset AWS_PROFILE AWS_DEFAULT_PROFILE
		# local-emu-env exits 2 on refusal; dry-run it in a nested subshell to keep the reason.
		# shellcheck disable=SC1091
		if ! refusal="$( (source "$ROOT/smokes/lib/local-emu-env.sh") 2>&1 >/dev/null)"; then
			echo "env: $(printf '%s\n' "$refusal" | grep -m1 'FATAL' || printf '%s\n' "$refusal" | tail -n1)"
			exit 2
		fi
		# shellcheck disable=SC1091
		source "$ROOT/smokes/lib/local-emu-env.sh" >/dev/null 2>&1
		host="$(python3 -c 'import sys; from urllib.parse import urlparse; print(urlparse(sys.argv[1]).hostname or "")' "$ep")"
		case "$host" in
		127.0.0.1 | localhost | ::1) ;;
		*)
			echo "env: refusing signed probe to non-loopback ${ep}"
			exit 2
			;;
		esac
		[[ -n "${_LOCALEMU_PREFLIGHT:-}" ]] && exit 0
		export AWS_MAX_ATTEMPTS=1 AWS_RETRY_MODE=standard
		set -f
		for call in "${calls[@]}"; do
			conn_t="$(_localemu_budget "$deadline" 2)"
			read_t="$(_localemu_budget "$deadline" 5)"
			if ((conn_t < 1)); then
				echo "${call%% *}: budget exhausted"
				exit 1
			fi
			# shellcheck disable=SC2086
			if ! err="$(aws --endpoint-url "$ep" --region "$AWS_DEFAULT_REGION" \
				--cli-connect-timeout "$conn_t" --cli-read-timeout "$read_t" $call 2>&1 >/dev/null)"; then
				echo "${call%% *}: $(printf '%s\n' "$err" | sed '/^[[:space:]]*$/d' | tail -n1)"
				exit 1
			fi
		done
	)
}

# localemu_wait_ready [endpoint] [timeout_s] [consecutive_passes] [extra calls]
# Extra calls are ';'-separated aws CLI args, e.g. "lambda list-functions --max-items 1".
# LOCALEMU_READY_BASE_CALLS replaces the default STS/IAM/EC2 set (same format) for
# emulators started with a narrow SERVICES list.
localemu_wait_ready() {
	local ep="${1:-${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}}"
	local timeout="${2:-180}" need="${3:-3}" extra="${4:-}"
	local start=$SECONDS deadline=$((SECONDS + timeout)) streak=0 last="" why rc
	if ! why="$(_LOCALEMU_PREFLIGHT=1 localemu_signed_ok "$ep" "$deadline")"; then
		echo "FAIL: LocalEmu readiness probe refused after 0s: ${why}" >&2
		return 1
	fi
	while ((SECONDS < deadline)); do
		if ! localemu_health_ok "$ep" "$(_localemu_budget "$deadline" 2)"; then
			last="health"
		elif ! localemu_init_ready "$ep" "$(_localemu_budget "$deadline" 2)"; then
			last="init"
		elif ! {
			why="$(localemu_signed_ok "$ep" "$deadline" "$extra")"
			rc=$?
			((rc == 0))
		}; then
			last="signed ${why}"
			if ((rc == 2)); then
				echo "FAIL: LocalEmu readiness probe refused after $((SECONDS - start))s: ${why}" >&2
				return 1
			fi
		else
			streak=$((streak + 1))
			((streak >= need)) && return 0
			((SECONDS + 1 < deadline)) && sleep 1
			continue
		fi
		streak=0
		((SECONDS + 2 < deadline)) && sleep 2 || break
	done
	echo "FAIL: LocalEmu not ready at ${ep} after $((SECONDS - start))s of ${timeout}s (last failing probe: ${last:-none})" >&2
	return 1
}
