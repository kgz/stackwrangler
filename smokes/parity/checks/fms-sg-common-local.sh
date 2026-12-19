#!/usr/bin/env bash
# Local-only: FMS SECURITY_GROUPS_COMMON fan-out to IncludeMap member account (#442, #1004).
#
# Source (local product): docs/network-firewall.md · docs/multi-account.md —
#   PutPolicy creates a managed SG in member accounts; List/GetComplianceStatus.
#   When LocalEmu started single-account (default `stackwrangler up`), maps
#   awsbox-a/b/c via PUT /_awsl/accounts and restores the prior map on cleanup.
# Source (AWS):
#   https://docs.aws.amazon.com/waf/latest/developerguide/security-group-policies.html
#   — SECURITY_GROUPS_COMMON policies manage SG config across accounts (org path).
# Real AWS skipped here: needs Organizations + FMS admin (not free/ephemeral).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
exec 3>&2
parity_setup
RESTORE_FAILED=0
trap exit_after_cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[[ "$PARITY_TARGET" == "local" ]] || parity_die "fms-sg-common is local-only (multi-account LocalEmu)"

SECRET="${STACKWRANGLER_SECRET_KEY:-${AWSBOX_SECRET_KEY:-stackwranglerstackwrangler}}"
ACCOUNTS_URL="${PARITY_EP%/}/_awsl/accounts"
RESTORE_NEEDED=0
RESTORE_PAYLOAD=""

account_for_key() {
	env -u AWS_SESSION_TOKEN AWS_ACCESS_KEY_ID="$1" AWS_SECRET_ACCESS_KEY="$SECRET" \
		command aws --endpoint-url "$PARITY_EP" --region "$PARITY_REGION" \
		sts get-caller-identity --query Account --output text 2>/dev/null || true
}

expect_put_400() {
	local label="$1" body="$2" code
	code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X PUT \
		-H "Content-Type: application/json" \
		--data-raw "$body" \
		"$ACCOUNTS_URL")"
	[[ "$code" == "400" ]] || parity_die "expected 400 on ${label} /_awsl/accounts PUT, got ${code}"
}

restore_accounts() {
	[[ "$RESTORE_NEEDED" -eq 1 ]] || return 0
	if ! curl -sf --max-time 5 -X PUT \
		-H "Content-Type: application/json" \
		-d "$RESTORE_PAYLOAD" \
		"$ACCOUNTS_URL" >/dev/null; then
		# fd 3 is the original stderr; run_cleanup discards fd 1/2
		echo "WARN: failed to restore ${ACCOUNTS_URL}; payload: ${RESTORE_PAYLOAD}" >&3
		RESTORE_FAILED=1
		return 1
	fi
	RESTORE_NEEDED=0
}

exit_after_cleanup() {
	local rc=$?
	run_cleanup
	[[ "$RESTORE_FAILED" -eq 1 && "$rc" -eq 0 ]] && rc=1
	exit "$rc"
}

got_a="$(account_for_key awsbox-a)"
got_b="$(account_for_key awsbox-b)"

prev_json="$(curl -sf --max-time 5 "$ACCOUNTS_URL")" \
	|| parity_die "GET ${ACCOUNTS_URL} failed"
RESTORE_PAYLOAD="$(PREV_JSON="$prev_json" python3 -c '
import json, os
d = json.loads(os.environ["PREV_JSON"])
print(json.dumps({
    "account_ids": d.get("account_ids", ""),
    "default_account_id": d.get("default_account_id", ""),
}))
')"
RESTORE_NEEDED=1
on_cleanup restore_accounts

expect_put_400 "empty body" ""
expect_put_400 "empty object" "{}"
expect_put_400 "unknown key" '{"account_id":"111111111111"}'
expect_put_400 "extra unknown key" '{"account_ids":"awsbox-a=111111111111","extra":1}'
expect_put_400 "both account_ids and accounts" '{"account_ids":"awsbox-a=111111111111","accounts":{}}'
expect_put_400 "invalid entry" '{"account_ids":"not-a-valid-mapping"}'
expect_put_400 "account_ids as object" '{"account_ids":{"awsbox-a":"111111111111"}}'
expect_put_400 "accounts as string" '{"accounts":"awsbox-a=111111111111"}'
after_probe_json="$(curl -sf --max-time 5 "$ACCOUNTS_URL")" \
	|| parity_die "GET ${ACCOUNTS_URL} failed after probes"
PREV_JSON="$prev_json" AFTER_JSON="$after_probe_json" python3 -c '
import json, os, sys
sys.exit(0 if json.loads(os.environ["PREV_JSON"]) == json.loads(os.environ["AFTER_JSON"]) else 1)
' || parity_die "invalid /_awsl/accounts PUT mutated state: ${prev_json} -> ${after_probe_json}"
parity_pass "invalid PUT /_awsl/accounts rejected (400); GET unchanged"

if [[ "$got_a" != "111111111111" || "$got_b" != "222222222222" ]]; then
	apply_payload="$(PREV_JSON="$prev_json" python3 -c '
import json, os
d = json.loads(os.environ["PREV_JSON"])
accounts = dict(d.get("accounts") or {})
accounts.update({
    "awsbox-a": "111111111111",
    "awsbox-b": "222222222222",
    "awsbox-c": "333333333333",
})
print(json.dumps({"accounts": accounts}))
')"
	curl -sf --max-time 5 -X PUT \
		-H "Content-Type: application/json" \
		-d "$apply_payload" \
		"$ACCOUNTS_URL" >/dev/null \
		|| parity_die "PUT ${ACCOUNTS_URL} failed"
	parity_pass "mapped awsbox-a/b/c via /_awsl/accounts"
fi

if [[ "$PARITY_KEEP" == "1" ]]; then
	AWSBOX_FMS_ORG_KEEP=1 "$ROOT/smokes/networking/fms-org-enforcement-smoke.sh"
else
	"$ROOT/smokes/networking/fms-org-enforcement-smoke.sh"
fi

if [[ "$RESTORE_NEEDED" -eq 1 && "$PARITY_KEEP" != "1" ]]; then
	restore_accounts || parity_die "failed to restore /_awsl/accounts"
	after_json="$(curl -sf --max-time 5 "$ACCOUNTS_URL")" \
		|| parity_die "GET ${ACCOUNTS_URL} failed after restore"
	PREV_JSON="$prev_json" AFTER_JSON="$after_json" python3 -c '
import json, os, sys
sys.exit(0 if json.loads(os.environ["PREV_JSON"]) == json.loads(os.environ["AFTER_JSON"]) else 1)
' || parity_die "expected /_awsl/accounts restored to ${prev_json}, got ${after_json}"
	after_a="$(account_for_key awsbox-a)"
	[[ "$after_a" == "$got_a" ]] \
		|| parity_die "expected awsbox-a restored to '${got_a}', got '${after_a}'"
	parity_pass "restored prior /_awsl/accounts (${after_json})"
fi

parity_finish
