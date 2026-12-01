#!/usr/bin/env bash
# Local-only: Network Firewall EvaluatePacket pass/drop (+ Suricata) (#441).
#
# Source (local product): docs/network-firewall.md — EvaluatePacket is a local-only
#   dataplane probe (not an AWS public API); asserts aws:pass / aws:drop.
# Source (AWS analogue): Suricata/NFW rule semantics are AWS-like; no dual-target
#   AWS call exists for EvaluatePacket.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/smokes/parity/lib/parity-common.sh"
parity_setup
[[ "$PARITY_TARGET" == "local" ]] || parity_die "nfw-evaluate-packet is local-only"
exec "$ROOT/smokes/networking/network-firewall-packet-smoke.sh"
