#!/usr/bin/env bash
# Local-only: FMS SECURITY_GROUPS_COMMON fan-out to IncludeMap member account (#442).
#
# Source (local product): docs/network-firewall.md · docs/multi-account.md —
#   PutPolicy creates a managed SG in member accounts; List/GetComplianceStatus.
# Source (AWS):
#   https://docs.aws.amazon.com/waf/latest/developerguide/security-group-policies.html
#   — SECURITY_GROUPS_COMMON policies manage SG config across accounts (org path).
# Real AWS skipped here: needs Organizations + FMS admin (not free/ephemeral).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
[[ "$PARITY_TARGET" == "local" ]] || parity_die "fms-sg-common is local-only (multi-account LocalEmu)"
exec "$ROOT/smokes/networking/fms-org-enforcement-smoke.sh"
