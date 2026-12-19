#!/usr/bin/env bash
# #1018: batch-resource-gate.sh up — flock serialises concurrent ups, timeout names the
# holder (exit 3), rc propagates, lock is released on signal, missing flock fails clearly.
# Offline: stub `docker` on PATH, fake commands, no LocalEmu.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
GATE="$ROOT/bin/batch-resource-gate.sh"

fail() {
	echo "FAIL: $*" >&2
	exit 1
}

tmp="$(mktemp -d)"
pids=()
cleanup() {
	for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done
	rm -rf "$tmp"
}
trap cleanup EXIT

mkdir -p "$tmp/bin"
cat >"$tmp/bin/docker" <<'EOF'
#!/usr/bin/env bash
[[ "$1" == ps ]] && [[ -n "${STUB_STACK:-}" ]] && echo "${STUB_STACK}-localstack-1"
exit 0
EOF
chmod +x "$tmp/bin/docker"

export PATH="$tmp/bin:$PATH"
export BATCH_GATE_LOCK="$tmp/gate.lock"
export BATCH_MIN_AVAIL_GIB=0
unset BATCH_MAX_LOCALEMU_STACKS STUB_STACK

# rc propagates
rc=0
"$GATE" up --interval 1 -- bash -c 'exit 7' >/dev/null 2>&1 || rc=$?
[[ "$rc" -eq 7 ]] || fail "rc not propagated: $rc"

# Two concurrent ups: second starts only after first ends.
job='echo "start $(date +%s.%N)"; sleep 3; echo "end $(date +%s.%N)"'
"$GATE" up --interval 1 -- bash -c "$job" >"$tmp/a.out" 2>&1 &
a=$!
sleep 0.5
"$GATE" up --interval 1 -- bash -c "$job" >"$tmp/b.out" 2>&1 &
b=$!
wait "$a" || fail "first up failed: $(cat "$tmp/a.out")"
wait "$b" || fail "second up failed: $(cat "$tmp/b.out")"
a_end="$(awk '/^end /{print $2}' "$tmp/a.out")"
b_start="$(awk '/^start /{print $2}' "$tmp/b.out")"
awk -v e="$a_end" -v s="$b_start" 'BEGIN { exit !(s >= e) }' \
	|| fail "not serialised: first end=$a_end second start=$b_start"

# Gate keeps refusing → exit 3 naming the holder stack; command never runs.
rc=0
out="$(STUB_STACK=awsl-wt-holder BATCH_MAX_LOCALEMU_STACKS=0 \
	"$GATE" up --timeout 2 --interval 1 -- touch "$tmp/ran" 2>&1)" || rc=$?
[[ "$rc" -eq 3 ]] || fail "gate timeout rc=$rc: $out"
grep -q "timeout after 2s — gate still refuses up" <<<"$out" || fail "no timeout message: $out"
grep -q "holder stack(s): awsl-wt-holder" <<<"$out" || fail "holder not named: $out"
[[ ! -e "$tmp/ran" ]] || fail "command ran despite timeout"

# Lock held by another up → exit 3 naming the lock holder.
"$GATE" up --interval 1 -- sleep 3 >/dev/null 2>&1 &
h=$!
pids+=("$h")
sleep 0.5
rc=0
out="$("$GATE" up --timeout 1 -- true 2>&1)" || rc=$?
[[ "$rc" -eq 3 ]] || fail "lock timeout rc=$rc: $out"
grep -q "waiting for lock" <<<"$out" || fail "no lock-wait message: $out"
grep -q "lock holder: pid=$h " <<<"$out" || fail "lock holder not named: $out"
wait "$h" || true

# SIGTERM on the holder releases the lock and kills its command.
"$GATE" up --interval 1 -- sleep 30 >/dev/null 2>&1 &
h=$!
pids+=("$h")
sleep 0.5
child="$(pgrep -P "$h" sleep || true)"
[[ -n "$child" ]] || fail "holder command not running"
kill -TERM "$h"
rc=0
wait "$h" || rc=$?
[[ "$rc" -eq 143 ]] || fail "holder rc after TERM=$rc"
! kill -0 "$child" 2>/dev/null || fail "holder command survived TERM"
start=$SECONDS
"$GATE" up --timeout 2 --interval 1 -- true >/dev/null 2>&1 || fail "lock not released after TERM"
((SECONDS - start <= 1)) || fail "lock release slow"

# No flock on PATH → clear failure.
nf="$tmp/noflock"
mkdir -p "$nf"
for c in bash dirname basename; do ln -s "$(command -v "$c")" "$nf/$c"; done
rc=0
out="$(PATH="$nf" "$GATE" up -- true 2>&1)" || rc=$?
[[ "$rc" -eq 2 ]] || fail "missing flock rc=$rc: $out"
grep -q "flock not found" <<<"$out" || fail "no flock message: $out"

echo "PASS: batch-resource-gate up (serialise, rc, timeout, lock wait, signal release, no flock)"
