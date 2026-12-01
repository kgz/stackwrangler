#!/usr/bin/env bash
# Thin local wrapper → dual-target parity check (#690).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export PARITY_TARGET=local
exec "$ROOT/smokes/parity/checks/lambda-init-duration.sh"
