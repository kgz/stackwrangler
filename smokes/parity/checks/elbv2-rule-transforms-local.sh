#!/usr/bin/env bash
# Local-only: ALB listener-rule url/host Transforms apply before actions (#816).
#
# Source (AWS):
#   https://docs.aws.amazon.com/elasticloadbalancing/latest/application/listener-rules.html
#   — Transforms (URL rewrite / host rewrite) run before forward/redirect/fixed-response.
# Source (local): docs/test-paths.md · smokes/networking/elbv2-rule-transforms-smoke.sh
# Real skipped here: needs ALB (~low $/hr) + different invoke harness; covered as low later.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
[[ "$PARITY_TARGET" == "local" ]] || parity_die "elbv2-rule-transforms check is local-only in this suite"
exec "$ROOT/smokes/networking/elbv2-rule-transforms-smoke.sh"
