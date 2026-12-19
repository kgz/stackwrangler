#!/usr/bin/env bash
# Lint (#1022): under `set -o pipefail`, `producer | grep -q …` can fail when
# grep exits on the first match and the producer dies with SIGPIPE (141).
# Flags `| grep/egrep/fgrep … -q|--quiet|--silent …` pipelines (also `|&`, env
# prefixes like `| LC_ALL=C grep`, `-q` anywhere in grep's args, pipelines
# continued over `|` / `\` line ends) in tracked shell scripts that set
# pipefail, everything under smokes/lib/ (sourced by pipefail scripts), and
# GitHub Actions workflows. Workflow `run:` steps default to `bash -e {0}` —
# pipefail only with an explicit `shell: bash` — so workflows are scanned as
# conservative hardening.
# Use `| grep … >/dev/null` or `grep -q … <<<"$VAR"`; opt out per line with `# grep-q-ok`.
# Offline — no LocalEmu / Docker.
#
# Usage: ./smokes/platform/grep-q-pipefail-lint.sh [--self-test]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

# Prints offending `file:line:text` for each path argument; exit 1 when any are found.
scan() {
	python3 - "$@" <<'PY'
import os
import re
import sys

GREPS = {'grep', 'egrep', 'fgrep'}
ARG_SHORT = set('efmABCdD')
ARG_LONG = {
    '--regexp', '--file', '--max-count', '--after-context', '--before-context',
    '--context', '--label', '--include', '--exclude', '--exclude-dir',
    '--exclude-from', '--binary-files', '--devices', '--directories',
    '--group-separator',
}
PIPE = re.compile(r'(?<![|\\])\|&?(?!\|)')
ASSIGN = re.compile(r'[A-Za-z_][A-Za-z0-9_]*=')
YAML_BLOCK = re.compile(r'^\s*(-\s+)?[\w.-]+:\s*[|>][-+0-9]*\s*$')
TERM = set('|;&)\n')


def strip_comment(line):
    q = None
    i = 0
    while i < len(line):
        c = line[i]
        if q == "'":
            if c == "'":
                q = None
        elif q == '"':
            if c == '\\':
                i += 1
            elif c == '"':
                q = None
        elif c == '\\':
            i += 1
        elif c in ('"', "'"):
            q = c
        elif c == '#' and (i == 0 or line[i - 1] in ' \t'):
            return line[:i]
        i += 1
    return line


def words_from(s, i):
    n = len(s)
    out = []
    while i < n and s[i] in ' \t\n':
        i += 1
    while True:
        while i < n and s[i] in ' \t':
            i += 1
        if i >= n or s[i] in TERM:
            return out, i
        buf = ''
        while i < n:
            c = s[i]
            if c in ' \t' or c in TERM:
                break
            if c == "'":
                j = s.find("'", i + 1)
                j = n if j < 0 else j
                buf += s[i + 1:j]
                i = j + 1
            elif c == '"':
                j = i + 1
                while j < n and s[j] != '"':
                    j += 2 if s[j] == '\\' else 1
                buf += s[i + 1:j]
                i = j + 1
            elif c == '\\':
                buf += s[i + 1:i + 2]
                i += 2
            elif s.startswith('$(', i):
                depth = 0
                j = i + 1
                while j < n:
                    if s[j] == '(':
                        depth += 1
                    elif s[j] == ')':
                        depth -= 1
                        if depth == 0:
                            break
                    j += 1
                buf += s[i:j + 1]
                i = j + 1
            elif c in '<>':
                buf += c
                i += 1
                if i < n and s[i] == '&':
                    buf += '&'
                    i += 1
            else:
                buf += c
                i += 1
        out.append(buf)


def quiet(args):
    skip = False
    for a in args:
        if skip:
            skip = False
            continue
        if a == '--':
            return False
        if a.startswith('--'):
            name = a.split('=', 1)[0]
            if name in ('--quiet', '--silent'):
                return True
            if '=' not in a and name in ARG_LONG:
                skip = True
            continue
        if a.startswith('-') and len(a) > 1:
            for k, ch in enumerate(a[1:]):
                if ch == 'q':
                    return True
                if ch in ARG_SHORT:
                    skip = k == len(a) - 2
                    break
    return False


def logical_lines(lines, yaml):
    group, spans = '', []
    for no, raw in enumerate(lines, 1):
        line = raw.rstrip('\n')
        if re.match(r'\s*#', line):
            if group:
                yield group, spans
                group, spans = '', []
            continue
        code = strip_comment(line).rstrip()
        spans.append((len(group), no, line))
        if code.endswith('\\'):
            group += code[:-1] + ' '
            continue
        if re.search(r'(?<![|\\])\|&?$', code) and not (yaml and YAML_BLOCK.match(code)):
            group += code + '\n'
            continue
        group += code
        yield group, spans
        group, spans = '', []
    if group:
        yield group, spans


def line_at(spans, pos):
    hit = spans[0]
    for sp in spans:
        if sp[0] <= pos:
            hit = sp
    return hit


def scan(path):
    rel = path.replace(os.sep, '/')
    with open(path, errors='replace') as f:
        lines = f.readlines()
    yaml = rel.startswith('.github/workflows/')
    always = yaml or rel.startswith('smokes/lib/')
    if not always and not any('pipefail' in l for l in lines):
        return []
    hits = []
    for text, spans in logical_lines(lines, yaml):
        for m in PIPE.finditer(text):
            words, end = words_from(text, m.end())
            k = 0
            while k < len(words) and (ASSIGN.match(words[k]) or words[k] in ('env', 'command')):
                k += 1
            if k >= len(words) or os.path.basename(words[k]) not in GREPS:
                continue
            if not quiet(words[k + 1:]):
                continue
            first = line_at(spans, m.start())
            last = line_at(spans, max(m.start(), end - 1))
            covered = [sp for sp in spans if first[1] <= sp[1] <= last[1]]
            if any('grep-q-ok' in sp[2] for sp in covered):
                continue
            hits.append(f'{rel}:{first[1]}:{first[2].strip()}')
    return hits


bad = []
for p in sys.argv[1:]:
    bad.extend(scan(p))
for h in bad:
    print(h)
sys.exit(1 if bad else 0)
PY
}

candidates() {
	git ls-files -- '*.sh' 'bin/*' 'docker/bin/*' 'smokes/lib/*' '.github/workflows/*.yml' '.github/workflows/*.yaml' |
		while IFS= read -r f; do
			[[ -f "$f" ]] || continue
			case "$f" in
			*.sh | smokes/lib/* | .github/workflows/*) echo "$f" ;;
			*) head -c 64 "$f" | grep -E '^#!.*(ba|z|k)?sh' >/dev/null && echo "$f" ;;
			esac
		done
}

self_test() {
	local tmp rc=0 i
	tmp="$(mktemp -d)"
	local -a bad=(
		'foo | grep -qx bar'                          # grep-q-ok
		'foo | grep -E -q bar || true'                # grep-q-ok
		'foo | egrep -q bar'                          # grep-q-ok
		'foo | fgrep -q bar'                          # grep-q-ok
		'foo |& grep -q bar'                          # grep-q-ok
		'foo | LC_ALL=C grep -q bar'                  # grep-q-ok
		'foo | grep -A 1 -q bar'                      # grep-q-ok
		'foo | grep --max-count=1 -q bar'             # grep-q-ok
		'foo | grep -e x -q'                          # grep-q-ok
		"foo | grep 'x' -q"                           # grep-q-ok
		'foo | grep -m1 -q bar'                       # grep-q-ok
		'foo | grep --quiet bar'                      # grep-q-ok
		'x="$(foo | grep -q bar && echo y)"'          # grep-q-ok
		$'foo |\n\tgrep -q bar'                       # grep-q-ok
		$'foo |&\n\tgrep -q bar'                      # grep-q-ok
		$'foo \\\n\t| grep -q bar'                    # grep-q-ok
		$'foo | grep -x \\\n\t-q bar'                 # grep-q-ok
	)
	local -a good=(
		'foo | grep -x bar >/dev/null'
		'grep -q bar <<<"$X"'
		'foo || grep -q bar file'                     # grep-q-ok
		$'foo ||\n\tgrep -q bar file'                 # grep-q-ok
		'# foo | grep -q bar'                         # grep-q-ok
		'foo | grep -q bar # grep-q-ok'               # grep-q-ok
		're="a\\| grep -q"'                           # grep-q-ok
		'foo | grep -e -q bar >/dev/null'             # grep-q-ok
		'foo | grep -- -q >/dev/null'                 # grep-q-ok
		'foo | grep -s bar >/dev/null 2>&1'
		'foo | sed -n p # then | grep -q x'           # grep-q-ok
		$'foo |\n\tgrep -q bar # grep-q-ok'           # grep-q-ok
		'grep -q bar file | true'
	)
	for i in "${!bad[@]}"; do
		printf '#!/usr/bin/env bash\nset -euo pipefail\n%s\n' "${bad[$i]}" >"$tmp/bad-$i.sh"
		scan "$tmp/bad-$i.sh" >/dev/null && { echo "FAIL self-test: not flagged: ${bad[$i]}" >&2; rc=1; }
	done
	for i in "${!good[@]}"; do
		printf '#!/usr/bin/env bash\nset -euo pipefail\n%s\n' "${good[$i]}" >"$tmp/good-$i.sh"
		scan "$tmp/good-$i.sh" || { echo "FAIL self-test: flagged: ${good[$i]}" >&2; rc=1; }
	done

	printf '#!/usr/bin/env bash\nfoo | grep -q bar\n' >"$tmp/no-pipefail.sh" # grep-q-ok
	scan "$tmp/no-pipefail.sh" || { echo "FAIL self-test: file without pipefail flagged" >&2; rc=1; }

	mkdir -p "$tmp/smokes/lib" "$tmp/.github/workflows"
	printf 'helper() { foo | grep -q bar; }\n' >"$tmp/smokes/lib/helper.sh" # grep-q-ok
	(cd "$tmp" && scan smokes/lib/helper.sh >/dev/null) && { echo "FAIL self-test: smokes/lib without pipefail not flagged" >&2; rc=1; }
	printf 'jobs:\n  a:\n    steps:\n      - run: git diff --name-only | grep -qE x\n' >"$tmp/.github/workflows/w.yml" # grep-q-ok
	(cd "$tmp" && scan .github/workflows/w.yml >/dev/null) && { echo "FAIL self-test: workflow -qE not flagged" >&2; rc=1; }
	printf 'jobs:\n  a:\n    steps:\n      - run: |\n          grep -q x file\n' >"$tmp/.github/workflows/block.yml" # grep-q-ok
	(cd "$tmp" && scan .github/workflows/block.yml) || { echo "FAIL self-test: YAML block scalar joined into a pipe" >&2; rc=1; }

	rm -rf "$tmp"
	return "$rc"
}

if [[ "${1:-}" == "--self-test" ]]; then
	self_test
	echo "OK grep-q-pipefail-lint self-test"
	exit 0
fi

self_test

files=()
while IFS= read -r f; do files+=("$f"); done < <(candidates)
if ! scan "${files[@]}"; then
	echo "FAIL: \`| grep -q\` under pipefail (SIGPIPE 141 risk) — use \`| grep … >/dev/null\` or \`grep -q … <<<\"\$VAR\"\` (opt out: # grep-q-ok)" >&2
	exit 1
fi
echo "OK grep-q-pipefail-lint"
