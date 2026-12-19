#!/usr/bin/env bash
# Gate high-cost LocalEmu / e2e work so batch workers do not OOM the host.
#
# Usage:
#   ./bin/batch-resource-gate.sh check          # exit 0 if OK to bring a stack up
#   ./bin/batch-resource-gate.sh check --need-up # same; require capacity for one more stack
#   ./bin/batch-resource-gate.sh status         # print counts (always 0)
#   ./bin/batch-resource-gate.sh down-others [<keep-project>]
#       Tear down other awsl-wt-* / batch compose projects (keeps <keep-project> if set).
#   ./bin/batch-resource-gate.sh up [--timeout SECS] [--interval SECS] -- <cmd...>
#       Take an exclusive flock shared by all worktrees, poll `check --need-up` until it
#       passes, run <cmd> holding the lock, release, exit with <cmd>'s rc.
#       Exit 3 on timeout (names the holder project). e.g.
#       ./bin/batch-resource-gate.sh up -- ./bin/stackwrangler up --force
#
# Env (optional):
#   BATCH_MAX_LOCALEMU_STACKS  default 1
#   BATCH_MIN_AVAIL_GIB        default 4
#   BATCH_GATE_LOCK            default ${XDG_RUNTIME_DIR:-/tmp}/stackwrangler-batch-gate.lock
#   BATCH_GATE_TIMEOUT         default 1800 (up)
#   BATCH_GATE_INTERVAL        default 30 (up)
set -euo pipefail

MAX_STACKS="${BATCH_MAX_LOCALEMU_STACKS:-1}"
MIN_AVAIL_GIB="${BATCH_MIN_AVAIL_GIB:-4}"
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"

list_stack_projects() {
	docker ps -a --format '{{.Names}}' 2>/dev/null \
		| sed -n \
			-e 's/-localstack-1$//p' \
			-e 's/-s3-1$//p' \
			-e 's/-ecr-registry-1$//p' \
			-e 's/-aws-redirect-1$//p' \
		| sort -u \
		| grep -E '^(awsl-wt-|stackwrangler)' || true
}

avail_gib() {
	# MemAvailable (kB) → GiB
	awk '/MemAvailable:/ { printf "%.1f", $2/1024/1024; exit }' /proc/meminfo
}

cmd="${1:-check}"
shift || true

case "$cmd" in
	status)
		projects="$(list_stack_projects)"
		n=0
		[[ -n "$projects" ]] && n="$(printf '%s\n' "$projects" | grep -c . || true)"
		echo "localemu_stacks=$n (max=$MAX_STACKS)"
		echo "avail_gib=$(avail_gib) (min=$MIN_AVAIL_GIB)"
		[[ -n "$projects" ]] && printf '%s\n' "$projects" | sed 's/^/  /'
		exit 0
		;;
	down-others)
		keep="${1:-}"
		list_stack_projects | while read -r p; do
			[[ -z "$p" ]] && continue
			[[ -n "$keep" && "$p" == "$keep" ]] && continue
			# Never auto-down a bare "stackwrangler" project without keep= — user may own it.
			# Batch worktrees are awsl-wt-*; tear those. Also tear awsl-wt-batch-*.
			case "$p" in
				awsl-wt-*) ;;
				*) continue ;;
			esac
			echo "down $p"
			docker compose -p "$p" down --remove-orphans >/dev/null 2>&1 || true
		done
		exit 0
		;;
	check)
		need_up=0
		for a in "$@"; do
			case "$a" in
				--need-up) need_up=1 ;;
			esac
		done
		projects="$(list_stack_projects)"
		n=0
		[[ -n "$projects" ]] && n="$(printf '%s\n' "$projects" | grep -c . || true)"
		avail="$(avail_gib)"
		ok=1
		# count only awsl-wt-* toward the stack cap (user's default stackwrangler allowed)
		wt_n=0
		if [[ -n "$projects" ]]; then
			wt_n="$(printf '%s\n' "$projects" | grep -cE '^awsl-wt-' || true)"
		fi
		if [[ "$need_up" -eq 1 && "$wt_n" -ge "$MAX_STACKS" ]]; then
			echo "batch-resource-gate: refuse up — $wt_n awsl-wt-* stack(s) already (max $MAX_STACKS)" >&2
			printf '%s\n' "$projects" | grep -E '^awsl-wt-' | sed 's/^/  /' >&2 || true
			echo "  tip: ./bin/batch-resource-gate.sh down-others" >&2
			ok=0
		fi
		# awk compare avail < min
		if awk -v a="$avail" -v m="$MIN_AVAIL_GIB" 'BEGIN { exit !(a+0 < m+0) }'; then
			echo "batch-resource-gate: refuse — avail ${avail}GiB < min ${MIN_AVAIL_GIB}GiB" >&2
			ok=0
		fi
		if [[ "$ok" -ne 1 ]]; then
			exit 1
		fi
		echo "batch-resource-gate: ok (awsl-wt stacks=$wt_n/$MAX_STACKS avail=${avail}GiB)"
		exit 0
		;;
	up)
		timeout="${BATCH_GATE_TIMEOUT:-1800}"
		interval="${BATCH_GATE_INTERVAL:-30}"
		while [[ $# -gt 0 ]]; do
			case "$1" in
				--timeout | --interval)
					if [[ $# -lt 2 ]]; then
						echo "batch-resource-gate up: $1 needs SECS" >&2
						exit 2
					fi
					[[ "$1" == --timeout ]] && timeout="$2" || interval="$2"
					shift 2
					;;
				--) shift; break ;;
				*) echo "batch-resource-gate up: unknown arg '$1' (use -- before the command)" >&2; exit 2 ;;
			esac
		done
		if [[ $# -eq 0 ]]; then
			echo "Usage: $0 up [--timeout SECS] [--interval SECS] -- <cmd...>" >&2
			exit 2
		fi
		if [[ ! "$timeout" =~ ^[0-9]+$ ]]; then
			echo "batch-resource-gate up: --timeout must be a non-negative integer (got '$timeout')" >&2
			exit 2
		fi
		if [[ ! "$interval" =~ ^[0-9]+$ ]] || ((10#$interval < 1)); then
			echo "batch-resource-gate up: --interval must be an integer >= 1 (got '$interval')" >&2
			exit 2
		fi
		timeout=$((10#$timeout))
		interval=$((10#$interval))
		if ! command -v flock >/dev/null 2>&1; then
			echo "batch-resource-gate up: flock not found — install util-linux (e.g. apt install util-linux)" >&2
			exit 2
		fi
		lock="${BATCH_GATE_LOCK:-${XDG_RUNTIME_DIR:-/tmp}/stackwrangler-batch-gate.lock}"
		deadline=$((SECONDS + timeout))

		holder_msg() {
			local wt
			wt="$(list_stack_projects | grep -E '^awsl-wt-' | paste -sd, - || true)"
			echo "  holder stack(s): ${wt:-none}" >&2
			if [[ "${1:-}" == lock && -s "$lock" ]]; then
				echo "  lock holder: $(cat "$lock" 2>/dev/null)" >&2
			fi
			echo "  tip: ./bin/batch-resource-gate.sh status / down-others" >&2
		}

		exec 9<>"$lock"
		if ! flock -x -w "$timeout" 9; then
			echo "batch-resource-gate up: timeout after ${timeout}s waiting for lock $lock" >&2
			holder_msg lock
			exit 3
		fi
		child=""
		release() {
			trap - EXIT INT TERM HUP
			if [[ -n "$child" ]]; then
				kill "$child" 2>/dev/null || true
				wait "$child" 2>/dev/null || true
			fi
			: >"$lock" 2>/dev/null || true
			flock -u 9 2>/dev/null || true
		}
		trap 'release' EXIT
		trap 'release; exit 130' INT
		trap 'release; exit 143' TERM
		trap 'release; exit 129' HUP
		printf 'pid=%s cwd=%s cmd=%s\n' "$$" "$PWD" "$*" >"$lock"

		until "$SELF" check --need-up; do
			if ((SECONDS >= deadline)); then
				echo "batch-resource-gate up: timeout after ${timeout}s — gate still refuses up" >&2
				holder_msg
				exit 3
			fi
			left=$((deadline - SECONDS))
			sleep "$((interval < left ? interval : left))" 9>&- &
			child=$!
			wait "$child" || true
			child=""
		done

		"$@" 9>&- <&0 &
		child=$!
		rc=0
		wait "$child" || rc=$?
		child=""
		exit "$rc"
		;;
	*)
		echo "Usage: $0 {check [--need-up]|status|down-others [keep-project]|up [--timeout SECS] [--interval SECS] -- <cmd...>}" >&2
		exit 2
		;;
esac
