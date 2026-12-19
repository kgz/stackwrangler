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

wait_until() { # desc cmd... — poll up to ~10s
	local desc="$1" n=0
	shift
	until "$@" >/dev/null 2>&1; do
		((++n <= 100)) || fail "timed out waiting for $desc"
		sleep 0.1
	done
}
wait_for() { wait_until "$1" test -e "$1"; }
wait_holder() { wait_until "lock holder pid=$1" grep -q "^pid=$1 " "$BATCH_GATE_LOCK"; }

# rc propagates
rc=0
"$GATE" up --interval 1 -- bash -c 'exit 7' >/dev/null 2>&1 || rc=$?
[[ "$rc" -eq 7 ]] || fail "rc not propagated: $rc"

# Two concurrent ups: b blocks in flock while a holds the lock, starts only after a ends.
"$GATE" up --interval 1 -- bash -c "echo \"start \$(date +%s.%N)\"; touch '$tmp/ready-a'; until [[ -e '$tmp/go-a' ]]; do sleep 0.1; done; echo \"end \$(date +%s.%N)\"" >"$tmp/a.out" 2>&1 &
a=$!
pids+=("$a")
wait_for "$tmp/ready-a"
wait_holder "$a"
"$GATE" up --interval 1 -- bash -c 'echo "start $(date +%s.%N)"' >"$tmp/b.out" 2>&1 &
b=$!
pids+=("$b")
wait_until "b blocked in flock" pgrep -P "$b" -x flock
touch "$tmp/go-a"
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
"$GATE" up --interval 1 -- bash -c "touch '$tmp/ready-h'; until [[ -e '$tmp/go-h' ]]; do sleep 0.1; done" >/dev/null 2>&1 &
h=$!
pids+=("$h")
wait_for "$tmp/ready-h"
wait_holder "$h"
rc=0
out="$("$GATE" up --timeout 1 -- true 2>&1)" || rc=$?
[[ "$rc" -eq 3 ]] || fail "lock timeout rc=$rc: $out"
grep -q "waiting for lock" <<<"$out" || fail "no lock-wait message: $out"
grep -q "lock holder: pid=$h " <<<"$out" || fail "lock holder not named: $out"
touch "$tmp/go-h"
wait "$h" || fail "lock holder failed"

# SIGTERM on the holder releases the lock and kills its command.
"$GATE" up --interval 1 -- bash -c "touch '$tmp/ready-t'; exec sleep 30" >/dev/null 2>&1 &
h=$!
pids+=("$h")
wait_for "$tmp/ready-t"
child="$(pgrep -P "$h" || true)"
[[ -n "$child" ]] || fail "holder command not running"
kill -TERM "$h"
rc=0
wait "$h" || rc=$?
[[ "$rc" -eq 143 ]] || fail "holder rc after TERM=$rc"
! kill -0 "$child" 2>/dev/null || fail "holder command survived TERM"
"$GATE" up --timeout 0 -- true >/dev/null 2>&1 || fail "lock not released after TERM"

# A daemon spawned inside <cmd> does not inherit the lock.
"$GATE" up --interval 1 -- bash -c "sleep 30 >/dev/null 2>&1 & echo \$! >'$tmp/daemon.pid'" >/dev/null 2>&1 \
	|| fail "daemon up failed"
daemon="$(cat "$tmp/daemon.pid")"
pids+=("$daemon")
kill -0 "$daemon" 2>/dev/null || fail "daemon not running"
"$GATE" up --timeout 0 -- true >/dev/null 2>&1 || fail "background daemon kept the lock"
kill "$daemon" 2>/dev/null || true

# Bad flag values → exit 2.
for args in "--timeout abc" "--timeout -1" "--interval 0" "--interval 1.5" "--timeout"; do
	rc=0
	# shellcheck disable=SC2086
	"$GATE" up $args -- true >/dev/null 2>&1 || rc=$?
	[[ "$rc" -eq 2 ]] || fail "'up $args' rc=$rc (want 2)"
done
rc=0
"$GATE" up --timeout 1 >/dev/null 2>&1 || rc=$?
[[ "$rc" -eq 2 ]] || fail "'up' without command rc=$rc (want 2)"

# No flock on PATH → clear failure.
nf="$tmp/noflock"
mkdir -p "$nf"
for c in bash dirname basename; do ln -s "$(command -v "$c")" "$nf/$c"; done
rc=0
out="$(PATH="$nf" "$GATE" up -- true 2>&1)" || rc=$?
[[ "$rc" -eq 2 ]] || fail "missing flock rc=$rc: $out"
grep -q "flock not found" <<<"$out" || fail "no flock message: $out"

echo "PASS: batch-resource-gate up (serialise, rc, timeout, lock wait, signal release, daemon, flags, no flock)"
