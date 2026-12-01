#!/usr/bin/env bash
# Local-only: persist path reports a store that fails to save (#843).
#
# Source (local product): docs/version-plan.md (v0.1.4 persist/prove) · issue #843.
# Source (AWS): n/a — LocalEmu persistence honesty, not an AWS API.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
[[ "$PARITY_TARGET" == "local" ]] || parity_die "persist-save-fail is local-only"
exec "$ROOT/smokes/platform/persist-save-fail-smoke.sh"
