#!/usr/bin/env bash
# Local-only: Get/UpdateEventSourceMapping works for kept mapping whose fn is Failed (#842).
#
# Source (AWS behaviour goal):
#   https://docs.aws.amazon.com/lambda/latest/api/API_GetEventSourceMapping.html
#   — Get returns the mapping even when the function is not invokable / failed;
#     local must not ResourceNotFoundException solely because the worker is down.
# Source (local product): docs/test-paths.md · issue #842 (persist restore window).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
[[ "$PARITY_TARGET" == "local" ]] || parity_die "esm-failed-fn-get is local-only (persist restore path)"
exec "$ROOT/smokes/lambda/sqs-esm-persist-failed-fn-smoke.sh"
