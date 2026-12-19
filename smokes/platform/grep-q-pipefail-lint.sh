#!/usr/bin/env bash
# Lint (#1022): under `set -o pipefail`, `producer | grep -q …` can fail when
# grep exits on the first match and the producer dies with SIGPIPE (141).
# Flags `| grep -…q…` / `--quiet` pipelines in tracked shell scripts and
# GitHub Actions workflows (default shell is `bash -eo pipefail`).
# Use `| grep … >/dev/null` or `grep -q … <<<"$VAR"`; opt out per line with `# grep-q-ok`.
# Offline — no LocalEmu / Docker.
#
# Usage: ./smokes/platform/grep-q-pipefail-lint.sh [--self-test]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

PATTERN='(^|[^|\\])\|[[:space:]]*grep([[:space:]]+-[a-zA-Z]+)*[[:space:]]+(-[a-zA-Z]*q[a-zA-Z]*|--quiet|--silent)([[:space:]]|$)'

# Prints offending `file:line:text`; returns 1 when any are found.
lint_file() {
	local f="$1" hits
	case "$f" in
	.github/workflows/*) ;;
	*) grep -E 'pipefail' "$f" >/dev/null 2>&1 || return 0 ;;
	esac
	hits="$(grep -nE "$PATTERN" "$f" 2>/dev/null | grep -vE '^[0-9]+:[[:space:]]*#' | grep -v 'grep-q-ok' || true)"
	[[ -z "$hits" ]] && return 0
	sed "s|^|${f}:|" <<<"$hits"
	return 1
}

candidates() {
	git ls-files -- '*.sh' 'bin/*' 'docker/bin/*' '.github/workflows/*.yml' '.github/workflows/*.yaml' |
		while IFS= read -r f; do
			[[ -f "$f" ]] || continue
			case "$f" in
			*.sh | .github/workflows/*) echo "$f" ;;
			*) head -c 64 "$f" | grep -E '^#!.*(ba|z|k)?sh' >/dev/null && echo "$f" ;;
			esac
		done
}

self_test() {
	local tmp rc
	tmp="$(mktemp -d)"
	printf '#!/usr/bin/env bash\nset -euo pipefail\nfoo | grep -qx bar\n' >"$tmp/bad.sh" # grep-q-ok
	printf '#!/usr/bin/env bash\nset -euo pipefail\nfoo | grep -E -q bar || true\n' >"$tmp/bad-split.sh" # grep-q-ok
	printf '#!/usr/bin/env bash\nset -euo pipefail\nfoo | grep -x bar >/dev/null\ngrep -q bar <<<"$X"\nfoo || grep -q bar file\n# foo | grep -q bar\nfoo | grep -q bar # grep-q-ok\nre="a\\| grep -q"\n' >"$tmp/good.sh" # grep-q-ok
	printf '#!/usr/bin/env bash\nfoo | grep -q bar\n' >"$tmp/no-pipefail.sh" # grep-q-ok
	mkdir -p "$tmp/.github/workflows"
	printf 'jobs:\n  a:\n    steps:\n      - run: git diff --name-only | grep -qE x\n' >"$tmp/.github/workflows/w.yml" # grep-q-ok

	rc=0
	(cd "$tmp" && lint_file bad.sh >/dev/null) && { echo "FAIL self-test: -qx pipeline not flagged" >&2; rc=1; }
	(cd "$tmp" && lint_file bad-split.sh >/dev/null) && { echo "FAIL self-test: -E -q pipeline not flagged" >&2; rc=1; }
	(cd "$tmp" && lint_file .github/workflows/w.yml >/dev/null) && { echo "FAIL self-test: workflow -qE not flagged" >&2; rc=1; }
	(cd "$tmp" && lint_file good.sh) || { echo "FAIL self-test: safe forms flagged" >&2; rc=1; }
	(cd "$tmp" && lint_file no-pipefail.sh) || { echo "FAIL self-test: file without pipefail flagged" >&2; rc=1; }
	rm -rf "$tmp"
	return "$rc"
}

if [[ "${1:-}" == "--self-test" ]]; then
	self_test
	echo "OK grep-q-pipefail-lint self-test"
	exit 0
fi

self_test

bad=0
while IFS= read -r f; do
	lint_file "$f" || bad=1
done < <(candidates)

if [[ "$bad" -ne 0 ]]; then
	echo "FAIL: \`| grep -q\` under pipefail (SIGPIPE 141 risk) — use \`| grep … >/dev/null\` or \`grep -q … <<<\"\$VAR\"\` (opt out: # grep-q-ok)" >&2
	exit 1
fi
echo "OK grep-q-pipefail-lint"
