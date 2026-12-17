#!/usr/bin/env bash
# EventBridge schedule cadence beyond rate(1 minute) (#317).
# Happy: non-wildcard cron(M H D MON ? YEAR) and cron(M H ? * <AWS weekday> *) fire in
#        their own minute (never early); rate(2 minutes) fires ~120s apart; a rule created
#        State=DISABLED stays quiet until enable-rule, then fires.
# Sad:   cron with a different weekday (AWS 1-7 = SUN-SAT) never fires.
# Runtime ~4-5 min wall clock (cron minute is 75-135s after deploy; rate needs two ticks).
# Slice: examples/serverless-v3-rest/slices/schedule
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SLICE="$ROOT/examples/serverless-v3-rest/slices/schedule"
# shellcheck disable=SC1091
[[ -f "$ROOT/.env" ]] && set -a && source "$ROOT/.env" && set +a
# shellcheck disable=SC1091
source "$ROOT/smokes/lib/local-emu-env.sh"

EP="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
REGION="${STACKWRANGLER_REGION:-${AWSBOX_REGION:-us-east-1}}"
export AWS_ACCESS_KEY_ID="${STACKWRANGLER_ACCESS_KEY:-${AWSBOX_ACCESS_KEY:-stackwrangler}}"
export AWS_SECRET_ACCESS_KEY="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
export AWS_DEFAULT_REGION="$REGION"

# Slack for Lambda cold start between the cron minute and the handler log line.
LATE="${AWSBOX_CADENCE_LATE:-45}"
RATE_DEADLINE="${AWSBOX_CADENCE_RATE_DEADLINE:-330}"
KEEP="${AWSBOX_SCHEDULE_KEEP:-0}"
TS="$(date +%s)"
STACK="awsbox-cadence-${TS}"
FN="awsbox-cadence-${TS}"
CODE_BUCKET="awsbox-cadence-code-${TS}"
R_RATE="awsbox-cadence-rate2-${TS}"
R_DIS="awsbox-cadence-dis-${TS}"
R_CRON="awsbox-cadence-cron-${TS}"
R_DOW="awsbox-cadence-dow-${TS}"
R_DECOY="awsbox-cadence-decoy-${TS}"
CLI_RULES=("$R_DIS" "$R_CRON" "$R_DOW" "$R_DECOY")
WORK=""

aws() { command aws --endpoint-url "$EP" --region "$REGION" "$@"; }

cleanup() {
	[[ "$KEEP" == "1" ]] && return 0
	local r
	for r in "${CLI_RULES[@]}"; do
		aws events remove-targets --rule "$r" --ids t >/dev/null 2>&1 || true
		aws events delete-rule --name "$r" >/dev/null 2>&1 || true
	done
	aws cloudformation delete-stack --stack-name "$STACK" >/dev/null 2>&1 || true
	aws s3 rb "s3://${CODE_BUCKET}" --force >/dev/null 2>&1 || true
	[[ -z "$WORK" ]] || rm -rf "$WORK"
}
trap cleanup EXIT

FAILS=0
fail() { echo "FAIL: $*" >&2; exit 1; }
check() { echo "FAIL: $*" >&2; FAILS=$((FAILS + 1)); }

# Invocation timestamps (ms, sorted) for one rule; the handler logs the event, which names the rule.
stamps() {
	aws logs filter-log-events --log-group-name "/aws/lambda/${FN}" \
		--filter-pattern "\"sweep-tick\" \"$1\"" --query 'events[].timestamp' --output text 2>/dev/null \
		| tr '\t' '\n' | grep -E '^[0-9]+$' | sort -n || true
}
# Scheduled-event `time` (epoch s, minute-truncated): the scheduler's own tick, independent of Lambda cold start.
event_times() {
	aws logs filter-log-events --log-group-name "/aws/lambda/${FN}" \
		--filter-pattern "\"sweep-tick\" \"$1\"" --query 'events[].message' --output text 2>/dev/null \
		| grep -oE '"time":"[^"]+"' | cut -d'"' -f4 | while read -r t; do date -u -d "$t" +%s; done | sort -n || true
}
count() { stamps "$1" | grep -c . || true; }

add_cli_rule() { # name state schedule
	aws events put-rule --name "$1" --state "$2" --schedule-expression "$3" >/dev/null
	aws lambda add-permission --function-name "$FN" --statement-id "$1" \
		--action lambda:InvokeFunction --principal events.amazonaws.com \
		--source-arn "$(aws events describe-rule --name "$1" --query Arn --output text)" >/dev/null
	aws events put-targets --rule "$1" \
		--targets "Id=t,Arn=$(aws lambda get-function --function-name "$FN" --query Configuration.FunctionArn --output text)" >/dev/null
}

WORK="$(mktemp -d)"
(cd "$SLICE/src" && zip -q "$WORK/function.zip" index.js)
aws s3 mb "s3://${CODE_BUCKET}" >/dev/null
aws s3 cp "$WORK/function.zip" "s3://${CODE_BUCKET}/function.zip" >/dev/null

aws cloudformation deploy \
	--stack-name "$STACK" \
	--template-file "$SLICE/template.yaml" \
	--capabilities CAPABILITY_NAMED_IAM \
	--no-fail-on-empty-changeset \
	--parameter-overrides \
	"FunctionName=$FN" "RuleName=$R_RATE" "RuleState=ENABLED" "GrantInvoke=true" \
	"ScheduleExpression=rate(2 minutes)" \
	"CodeBucket=${CODE_BUCKET}" "CodeKey=function.zip" >/dev/null
for _ in $(seq 1 60); do
	st="$(aws lambda get-function --function-name "$FN" --query 'Configuration.State' --output text 2>/dev/null || echo Pending)"
	[[ "$st" == "Active" ]] && break
	sleep 2
done
[[ "$st" == "Active" ]] || fail "$FN never became Active (state=${st})"
DEPLOYED="$(date +%s)"

# Cron minute: 75-135s ahead, so rules exist well before it.
NOW="$(date +%s)"
T=$(((NOW + 75 + 59) / 60 * 60))
cron_field() { date -u -d "@$T" "+%-$1"; }
H="$(cron_field H)"
M="$(cron_field M)"
D="$(cron_field d)"
MON="$(cron_field m)"
YEAR="$(date -u -d "@$T" +%Y)"
WDAY="$(date -u -d "@$T" +%w)"
AWS_DOW=$((WDAY + 1))
# Number the old pass-through read as today's weekday; AWS reads it as the day before.
DECOY_DOW=$((WDAY == 0 ? 7 : WDAY))

EXPR_CRON="cron(${M} ${H} ${D} ${MON} ? ${YEAR})"
EXPR_DOW="cron(${M} ${H} ? * ${AWS_DOW} *)"
EXPR_DECOY="cron(${M} ${H} ? * ${DECOY_DOW} *)"
add_cli_rule "$R_CRON" ENABLED "$EXPR_CRON"
add_cli_rule "$R_DOW" ENABLED "$EXPR_DOW"
add_cli_rule "$R_DECOY" ENABLED "$EXPR_DECOY"
add_cli_rule "$R_DIS" DISABLED 'rate(1 minute)'

[[ "$(aws events describe-rule --name "$R_CRON" --query ScheduleExpression --output text)" == "$EXPR_CRON" ]] \
	|| fail "describe-rule did not return ${EXPR_CRON}"
[[ "$(aws events describe-rule --name "$R_DIS" --query State --output text)" == "DISABLED" ]] \
	|| fail "${R_DIS} not created DISABLED"
echo "cron minute $(date -u -d "@$T" '+%F %H:%M')Z: ${EXPR_CRON} | ${EXPR_DOW} | decoy ${EXPR_DECOY}"

# Before the cron minute: nothing fired early, the DISABLED rule is quiet.
while (($(date +%s) < T - 3)); do
	sleep 3
done
for r in "$R_CRON" "$R_DOW" "$R_DECOY" "$R_DIS"; do
	n="$(count "$r")"
	[[ "$n" == "0" ]] || check "${r} invoked ${n} time(s) before its minute / while disabled"
done

aws events enable-rule --name "$R_DIS"
[[ "$(aws events describe-rule --name "$R_DIS" --query State --output text)" == "ENABLED" ]] \
	|| fail "${R_DIS} not ENABLED after enable-rule"
ENABLED_AT="$(date +%s)"

echo "waiting for cron, enable-after-disabled, and two rate(2 minutes) ticks…"
deadline=$((T + 60 + LATE + 60))
rate_deadline=$((DEPLOYED + RATE_DEADLINE))
while true; do
	nowt="$(date +%s)"
	nc="$(count "$R_CRON")"
	nd="$(count "$R_DOW")"
	ne="$(count "$R_DIS")"
	nr="$(count "$R_RATE")"
	((nc >= 1 && nd >= 1 && ne >= 1 && nr >= 2)) && break
	((nowt >= deadline && nowt >= rate_deadline)) && break
	sleep 5
done
# Let a wrongly-scheduled decoy show up after the cron minute.
while (($(date +%s) < T + 60 + LATE)); do
	sleep 3
done

in_minute() { # rule label
	local s first et
	first="$(stamps "$1" | head -1)"
	[[ -n "$first" ]] || { check "$2 never fired"; return 0; }
	s=$((first / 1000))
	((s >= T)) || check "$2 fired ${first}ms, before its minute ($((T * 1000)))"
	((s < T + 60 + LATE)) || check "$2 fired $((s - T))s after its minute start (limit $((60 + LATE)))"
	et="$(event_times "$1" | head -1)"
	[[ "$et" == "$T" ]] || check "$2 scheduled-event time ${et:-none}, expected ${T}"
}
in_minute "$R_CRON" "$EXPR_CRON"
in_minute "$R_DOW" "$EXPR_DOW"
[[ "$(count "$R_DECOY")" == "0" ]] || check "wrong-weekday ${EXPR_DECOY} fired"

first_dis="$(stamps "$R_DIS" | head -1)"
if [[ -z "$first_dis" ]]; then
	check "${R_DIS} never fired after enable-rule"
else
	((first_dis / 1000 >= ENABLED_AT)) || check "${R_DIS} fired before enable-rule"
fi

mapfile -t RATE < <(event_times "$R_RATE")
if ((${#RATE[@]} < 2)); then
	check "rate(2 minutes) fired ${#RATE[@]} time(s) in $((RATE_DEADLINE))s; need 2"
else
	gap=$((RATE[1] - RATE[0]))
	((gap == 120)) || check "rate(2 minutes) scheduled-event gap ${gap}s; expected 120s"
	echo "rate(2 minutes) gap ${gap}s"
fi

((FAILS == 0)) || exit 1
echo "OK: events schedule cadence: cron in-minute (dom/mon/year + AWS weekday), decoy weekday quiet, rate(2 minutes) ~120s, enable-after-create-disabled"
