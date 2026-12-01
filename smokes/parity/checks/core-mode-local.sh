#!/usr/bin/env bash
# Local-only: Core Mode single-container first-run (#831).
#
# Source (local product): docs/docker-install.md · docs/version-plan.md (v0.1.4) —
#   docker run -p 4566:4566 -p 3000:3000; no host sock / --network host / ~/.aws mutation.
# Source (AWS): n/a — product install mode, not an AWS API.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
# Core Mode brings its own container; do not require a pre-existing LocalEmu.
: "${PARITY_TARGET:?PARITY_TARGET must be local or real}"
[[ "$PARITY_TARGET" == "local" ]] || {
	echo "FAIL: core-mode is local-only" >&2
	exit 1
}
echo "==> parity target=local (core-mode; self-contained docker run)"
export STACKWRANGLER_SMOKE_SKIP_BUILD="${STACKWRANGLER_SMOKE_SKIP_BUILD:-0}"
exec "$ROOT/smokes/platform/docker-core-mode-smoke.sh"
