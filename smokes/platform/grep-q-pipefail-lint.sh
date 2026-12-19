#!/usr/bin/env bash
# Lint (#1022): under `set -o pipefail`, `producer | grep -q …` can fail when
# grep exits on the first match and the producer dies with SIGPIPE (141).
# Flags `| grep/egrep/fgrep … -q|--quiet|--silent …` pipelines (also `|&`,
# subshells `| ( grep -q … )`, env/wrapper prefixes like `| LC_ALL=C grep`,
# `| sudo grep`, `| time grep`, `-q` anywhere in grep's args, and pipelines
# continued over `\`, `|`, blank lines, or comments) in tracked shell scripts
# that set pipefail, everything under smokes/lib/ and smokes/parity/lib/ (sourced by pipefail scripts),
# and GitHub Actions workflows. Quotes ('…', "…", multi-line strings) and
# heredoc bodies (<<EOF, <<'EOF', <<-EOF) are lexed and skipped so literal
# `| grep -q` text does not false-positive. Workflow `run:` steps default to
# `bash -e {0}` — pipefail only with an explicit `shell: bash` — so workflows
# are scanned as conservative hardening.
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
WRAPPERS_NOARG = {
    'env': {'-i', '-0', '--ignore-environment'},
    'command': {'-p'},
    'time': {'-p', '--portability'},
    'sudo': {'-A', '-B', '-E', '-H', '-K', '-N', '-P', '-S', '-V', '-b', '-e', '-i', '-k', '-l', '-n', '-s', '-v'},
    'nice': set(),
    'nohup': set(),
}
WRAPPERS_1ARG = {
    'env': {'-u', '--unset', '-C', '--chdir', '-S', '--split-string'},
    'sudo': {'-C', '-D', '-R', '-T', '-U', '-g', '-h', '-p', '-r', '-t', '-u'},
    'nice': {'-n', '--adjustment'},
}
ASSIGN = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*=')
META = set(' \t\n|&;()<>')
RUN_KEY = re.compile(r'^(\s*(?:-\s+)?)(run)\s*:\s*(.*)$')
BLOCK_HDR = re.compile(r'^[|>][-+0-9]*\s*(?:#.*)?$')


class Lexer:
    def __init__(self, lines):
        # lines: [(lineno, code_line, orig_line)]
        self.lines = lines
        self.n = len(lines)
        self.li = 0
        self.ci = 0
        self.heredocs = []
        self.tokens = []
        self.streams = [self.tokens]

    def at_end(self):
        return self.li >= self.n

    def cur_line(self):
        return self.lines[self.li][1] if self.li < self.n else ''

    def consume_line_cont(self):
        while self.li < self.n:
            s = self.lines[self.li][1]
            if self.ci == len(s) - 1 and s[self.ci] == '\\' and self.li + 1 < self.n:
                self.li += 1
                self.ci = 0
            else:
                break

    def next_char_in_quote(self, allow_bs_nl=True):
        if self.li >= self.n:
            return None
        if allow_bs_nl:
            self.consume_line_cont()
            if self.li >= self.n:
                return None
        s = self.lines[self.li][1]
        if self.ci >= len(s):
            self.li += 1
            self.ci = 0
            return '\n'
        c = s[self.ci]
        self.ci += 1
        return c

    def consume_heredocs(self):
        while self.heredocs and self.li < self.n:
            delim, strip_tabs = self.heredocs.pop(0)
            while self.li < self.n:
                txt = self.lines[self.li][1]
                self.li += 1
                self.ci = 0
                if (txt.lstrip('\t') if strip_tabs else txt) == delim:
                    break

    def scan_cmd_subst(self):
        saved = self.tokens
        sub = []
        self.tokens = sub
        self.streams.append(sub)
        self.scan_list(stop_rparen=True)
        self.tokens = saved

    def read_sq(self):
        out = []
        while not self.at_end():
            c = self.next_char_in_quote(allow_bs_nl=False)
            if c is None or c == "'":
                break
            out.append(c)
        return ''.join(out)

    def read_ansic(self):
        out = []
        while not self.at_end():
            c = self.next_char_in_quote(allow_bs_nl=True)
            if c is None or c == "'":
                break
            if c == '\\':
                c2 = self.next_char_in_quote(allow_bs_nl=False)
                if c2 is not None:
                    out.append(c2)
            else:
                out.append(c)
        return ''.join(out)

    def read_bt(self, in_dq=False):
        buf = []
        cur_li = self.li
        sub_lines = []
        while not self.at_end():
            c = self.next_char_in_quote(allow_bs_nl=True)
            if c is None or c == '`':
                break
            if c == '\\':
                s = self.cur_line()
                if self.ci < len(s) and s[self.ci] in ('\\', '`', '$') + (('"',) if in_dq else ()):
                    c = s[self.ci]
                    self.ci += 1
            if c == '\n':
                idx = min(cur_li, self.n - 1)
                sub_lines.append((self.lines[idx][0], ''.join(buf), self.lines[idx][2]))
                buf = []
                cur_li = self.li
            else:
                buf.append(c)
        if buf or not sub_lines:
            idx = min(cur_li, self.n - 1) if self.n else 0
            orig = self.lines[idx][2] if self.n else ''
            no = self.lines[idx][0] if self.n else 1
            sub_lines.append((no, ''.join(buf), orig))
        sub = Lexer(sub_lines)
        sub.scan_list(stop_rparen=False)
        # Map sub line indices back to parent line indices by lineno
        by_no = {self.lines[i][0]: i for i in range(self.n)}
        for st in sub.streams:
            mapped = [(k, v, by_no.get(sub.lines[s][0], 0), by_no.get(sub.lines[e][0], 0)) for k, v, s, e in st]
            self.streams.append(mapped)
        return '`...`'

    def try_read_arith(self):
        saved = (self.li, self.ci, list(self.heredocs), len(self.streams))
        inner = 0
        while not self.at_end():
            self.consume_line_cont()
            if self.at_end():
                break
            s = self.cur_line()
            if self.ci >= len(s):
                self.li += 1
                self.ci = 0
                continue
            if s.startswith('$((', self.ci):
                self.ci += 3
                if not self.try_read_arith():
                    self.ci -= 1
                    self.scan_cmd_subst()
                continue
            if s.startswith('$(', self.ci):
                self.ci += 2
                self.scan_cmd_subst()
                continue
            c = s[self.ci]
            self.ci += 1
            if c == '\\' and self.ci < len(s):
                self.ci += 1
            elif c == "'":
                self.read_sq()
            elif c == '"':
                self.read_dq()
            elif c == '`':
                self.read_bt(in_dq=False)
            elif c == '(':
                inner += 1
            elif c == ')':
                if inner > 0:
                    inner -= 1
                else:
                    self.consume_line_cont()
                    s2 = self.cur_line()
                    if not self.at_end() and self.ci < len(s2) and s2[self.ci] == ')':
                        self.ci += 1
                        return True
                    break
        self.li, self.ci, self.heredocs, n_st = saved
        del self.streams[n_st:]
        return False

    def read_dol_arith_or_subst(self):
        self.ci += 3
        if not self.try_read_arith():
            self.ci -= 1
            self.scan_cmd_subst()
        return '$((...))'

    def read_braced(self):
        depth = 1
        while not self.at_end() and depth > 0:
            self.consume_line_cont()
            if self.at_end():
                break
            s = self.cur_line()
            if self.ci >= len(s):
                self.li += 1
                self.ci = 0
                continue
            if s.startswith('$((', self.ci):
                self.read_dol_arith_or_subst()
                continue
            if s.startswith('$(', self.ci):
                self.ci += 2
                self.scan_cmd_subst()
                continue
            if s.startswith('${', self.ci):
                self.ci += 2
                depth += 1
                continue
            if s.startswith("$'", self.ci):
                self.ci += 2
                self.read_ansic()
                continue
            c = s[self.ci]
            self.ci += 1
            if c == '\\' and self.ci < len(s):
                self.ci += 1
            elif c == "'":
                self.read_sq()
            elif c == '"':
                self.read_dq()
            elif c == '`':
                self.read_bt(in_dq=False)
            elif c == '}':
                depth -= 1
        return '${...}'

    def read_dq(self):
        out = []
        while not self.at_end():
            self.consume_line_cont()
            if self.at_end():
                break
            s = self.cur_line()
            if self.ci >= len(s):
                self.li += 1
                self.ci = 0
                out.append('\n')
                continue
            if s.startswith('$((', self.ci):
                out.append(self.read_dol_arith_or_subst())
                continue
            if s.startswith('$(', self.ci):
                self.ci += 2
                self.scan_cmd_subst()
                out.append('$(...)')
                continue
            if s.startswith('${', self.ci):
                self.ci += 2
                out.append(self.read_braced())
                continue
            c = s[self.ci]
            self.ci += 1
            if c == '"':
                break
            if c == '\\':
                if self.ci < len(s):
                    out.append(s[self.ci])
                    self.ci += 1
            elif c == '`':
                out.append(self.read_bt(in_dq=True))
            else:
                out.append(c)
        return ''.join(out)

    def read_word(self):
        start_li = self.li
        out = []
        raw_quoted = False
        while not self.at_end():
            self.consume_line_cont()
            if self.at_end():
                break
            s = self.cur_line()
            if self.ci >= len(s) or s[self.ci] in META:
                break
            if s.startswith('$((', self.ci):
                out.append(self.read_dol_arith_or_subst())
                continue
            if s.startswith('$(', self.ci):
                self.ci += 2
                self.scan_cmd_subst()
                out.append('$(...)')
                continue
            if s.startswith('${', self.ci):
                self.ci += 2
                out.append(self.read_braced())
                continue
            if s.startswith("$'", self.ci):
                raw_quoted = True
                self.ci += 2
                out.append(self.read_ansic())
                continue
            if s.startswith('$"', self.ci):
                raw_quoted = True
                self.ci += 2
                out.append(self.read_dq())
                continue
            c = s[self.ci]
            if c == "'":
                raw_quoted = True
                self.ci += 1
                out.append(self.read_sq())
            elif c == '"':
                raw_quoted = True
                self.ci += 1
                out.append(self.read_dq())
            elif c == '`':
                self.ci += 1
                out.append(self.read_bt(in_dq=False))
            elif c == '\\':
                raw_quoted = True
                self.ci += 1
                s = self.cur_line()
                if self.ci < len(s):
                    out.append(s[self.ci])
                    self.ci += 1
            else:
                out.append(c)
                self.ci += 1
        end_li = min(self.li, self.n - 1)
        return ''.join(out), raw_quoted, start_li, end_li

    def read_dbrack(self):
        while not self.at_end():
            self.consume_line_cont()
            if self.at_end():
                break
            s = self.cur_line()
            if self.ci >= len(s):
                self.li += 1
                self.ci = 0
                self.consume_heredocs()
                continue
            if s[self.ci] in ' \t':
                self.ci += 1
                continue
            if s[self.ci] == '#' and (self.ci == 0 or s[self.ci - 1] in ' \t'):
                self.ci = len(s)
                continue
            if (
                (self.ci == 0 or s[self.ci - 1] in META)
                and s.startswith(']]', self.ci)
                and (self.ci + 2 >= len(s) or s[self.ci + 2] in META or s[self.ci + 2] == '#')
            ):
                self.ci += 2
                return
            if s.startswith('$((', self.ci):
                self.read_dol_arith_or_subst()
            elif s.startswith('$(', self.ci):
                self.ci += 2
                self.scan_cmd_subst()
            elif s.startswith('${', self.ci):
                self.ci += 2
                self.read_braced()
            elif s.startswith("$'", self.ci):
                self.ci += 2
                self.read_ansic()
            elif s[self.ci] == "'":
                self.ci += 1
                self.read_sq()
            elif s[self.ci] == '"':
                self.ci += 1
                self.read_dq()
            elif s[self.ci] == '`':
                self.ci += 1
                self.read_bt(in_dq=False)
            elif s[self.ci] == '\\':
                self.ci += 2
            else:
                self.ci += 1

    def scan_list(self, stop_rparen=False):
        case_stack = []
        at_cmd_start = True
        while not self.at_end():
            self.consume_line_cont()
            if self.at_end():
                break
            s = self.cur_line()
            if self.ci >= len(s):
                li_now = self.li
                self.tokens.append(('NL', '\n', li_now, li_now))
                self.li += 1
                self.ci = 0
                self.consume_heredocs()
                if not (case_stack and case_stack[-1] in ('WORD', 'IN', 'PAT')):
                    at_cmd_start = True
                continue
            c = s[self.ci]
            if c in ' \t':
                self.ci += 1
                continue
            if c == '#':
                self.ci = len(s)
                continue
            if case_stack and case_stack[-1] == 'PAT':
                if c in ('(', '|'):
                    self.ci += 1
                    continue
                if c == ')':
                    self.ci += 1
                    case_stack[-1] = 'BODY'
                    at_cmd_start = True
                    continue
                if c in META:
                    case_stack.pop()
                    continue
                w, rq, _, _ = self.read_word()
                if not rq and w == 'esac':
                    case_stack.pop()
                    at_cmd_start = False
                continue
            if c == ';':
                if s.startswith(';;&', self.ci):
                    op = ';;&'; self.ci += 3
                elif s.startswith(';;', self.ci) or s.startswith(';&', self.ci):
                    op = s[self.ci:self.ci + 2]; self.ci += 2
                else:
                    op = ';'; self.ci += 1
                self.tokens.append(('SEP', op, self.li, self.li))
                if op in (';;', ';&', ';;&') and case_stack and case_stack[-1] == 'BODY':
                    case_stack[-1] = 'PAT'
                at_cmd_start = True
                continue
            if c == ')':
                self.ci += 1
                self.tokens.append(('RPAREN', ')', self.li, self.li))
                if stop_rparen:
                    return True
                at_cmd_start = True
                continue
            if c == '(':
                if s.startswith('((', self.ci):
                    self.ci += 2
                    if self.try_read_arith():
                        at_cmd_start = False
                        continue
                    self.ci -= 2
                if not at_cmd_start and s.startswith('()', self.ci):
                    self.ci += 2
                    at_cmd_start = True
                    continue
                self.tokens.append(('LPAREN', '(', self.li, self.li))
                self.ci += 1
                self.scan_list(stop_rparen=True)
                at_cmd_start = False
                continue
            if c == '|':
                if s.startswith('||', self.ci):
                    self.tokens.append(('SEP', '||', self.li, self.li))
                    self.ci += 2
                elif s.startswith('|&', self.ci):
                    self.tokens.append(('PIPE', '|&', self.li, self.li))
                    self.ci += 2
                else:
                    self.tokens.append(('PIPE', '|', self.li, self.li))
                    self.ci += 1
                at_cmd_start = True
                continue
            if c == '&':
                if s.startswith('&&', self.ci):
                    self.tokens.append(('SEP', '&&', self.li, self.li))
                    self.ci += 2
                elif s.startswith('&>>', self.ci) or s.startswith('&>', self.ci):
                    op = '&>>' if s.startswith('&>>', self.ci) else '&>'
                    self.ci += len(op)
                    while self.ci < len(self.cur_line()) and self.cur_line()[self.ci] in ' \t':
                        self.ci += 1
                    if not self.at_end() and self.ci < len(self.cur_line()) and self.cur_line()[self.ci] not in META:
                        self.read_word()
                    self.tokens.append(('REDIR', op, self.li, self.li))
                    continue
                else:
                    self.tokens.append(('SEP', '&', self.li, self.li))
                    self.ci += 1
                at_cmd_start = True
                continue
            m_fd = re.match(r'[0-9]+(?=[<>])', s[self.ci:])
            if m_fd or c in '<>':
                li_r = self.li
                if m_fd:
                    self.ci += len(m_fd.group(0))
                s = self.cur_line()
                for rop in ('<<<', '<<-', '<<', '<&', '>&', '<>', '>>', '>|', '<', '>'):
                    if s.startswith(rop, self.ci):
                        self.ci += len(rop)
                        break
                while not self.at_end():
                    self.consume_line_cont()
                    s2 = self.cur_line()
                    if self.ci < len(s2) and s2[self.ci] in ' \t':
                        self.ci += 1
                    else:
                        break
                if not self.at_end() and self.ci < len(self.cur_line()) and self.cur_line()[self.ci] not in META:
                    w, _, _, _ = self.read_word()
                    if rop in ('<<', '<<-') and w:
                        self.heredocs.append((w, rop == '<<-'))
                self.tokens.append(('REDIR', rop, li_r, min(self.li, self.n - 1)))
                continue
            w, rq, sli, eli = self.read_word()
            if case_stack:
                if case_stack[-1] == 'WORD':
                    case_stack[-1] = 'IN'
                    continue
                if case_stack[-1] == 'IN' and not rq and w == 'in':
                    case_stack[-1] = 'PAT'
                    continue
            if at_cmd_start and not rq:
                if w == '[[':
                    self.read_dbrack()
                    at_cmd_start = False
                    continue
                if w == 'case':
                    case_stack.append('WORD')
                    at_cmd_start = False
                    continue
                if w == 'esac' and case_stack:
                    case_stack.pop()
                    at_cmd_start = False
                    continue
                if w in ('then', 'do', 'else', 'elif', 'if', 'while', 'until', '{', '!'):
                    self.tokens.append(('KW', w, sli, eli))
                    at_cmd_start = True
                    continue
            self.tokens.append(('WORD', w, sli, eli))
            at_cmd_start = False
        return False


def strip_wrappers(words):
    k = 0
    while k < len(words):
        w = words[k]
        if ASSIGN.match(w):
            k += 1
            continue
        base = os.path.basename(w)
        if base not in WRAPPERS_NOARG:
            break
        k += 1
        noarg = WRAPPERS_NOARG[base]
        onearg = WRAPPERS_1ARG.get(base, set())
        while k < len(words):
            a = words[k]
            if base == 'env' and ASSIGN.match(a):
                k += 1
            elif a == '--':
                k += 1
                break
            elif a in noarg or (base == 'sudo' and a.startswith('--preserve-env')):
                k += 1
            elif a in onearg:
                k += 2
            elif a.startswith('--') and '=' in a and a.split('=', 1)[0] in onearg:
                k += 1
            elif len(a) > 2 and a[:2] in onearg:
                k += 1
            else:
                break
    return words[k:]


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


YAML_DQ_ESC = {'"': '"', '\\': '\\', '/': '/', 'n': '\n', 'r': '\r', 't': '\t', '0': '\0'}


def unquote_yaml_dq(code):
    buf = []
    k = 1
    n = len(code)
    while k < n:
        c = code[k]
        if c == '\\' and k + 1 < n:
            nxt = code[k + 1]
            buf.append(YAML_DQ_ESC.get(nxt, '\\' + nxt))
            k += 2
            continue
        if c == '"':
            tail = code[k + 1:].lstrip()
            if not tail or tail.startswith('#'):
                return ''.join(buf)
            return None
        buf.append(c)
        k += 1
    return None


def yaml_scripts(raw_lines):
    scripts = []
    n = len(raw_lines)
    i = 0
    while i < n:
        line = raw_lines[i].rstrip('\n')
        m = RUN_KEY.match(line)
        if not m:
            i += 1
            continue
        run_col = m.start(2)
        val = m.group(3)
        if BLOCK_HDR.match(val):
            i += 1
            block = []
            while i < n:
                bline = raw_lines[i].rstrip('\n')
                stripped = bline.lstrip(' ')
                if stripped and (len(bline) - len(stripped)) <= run_col:
                    break
                block.append((i + 1, bline))
                i += 1
            nonempty = [len(b) - len(b.lstrip(' ')) for _, b in block if b.strip()]
            if nonempty:
                pad = min(nonempty)
                scripts.append([(no, b[pad:] if len(b) >= pad else '', b) for no, b in block])
        else:
            code = val.strip()
            if len(code) >= 2 and code[0] == "'":
                endq = code.find("'", 1)
                while endq != -1 and code[endq:endq + 2] == "''":
                    endq = code.find("'", endq + 2)
                if endq != -1 and (endq == len(code) - 1 or code[endq + 1:].lstrip().startswith('#')):
                    code = code[1:endq].replace("''", "'")
            elif len(code) >= 2 and code[0] == '"':
                unq = unquote_yaml_dq(code)
                if unq is not None:
                    code = unq
            scripts.append([(i + 1, code, line)])
            i += 1
    return scripts


def check_script(rel, lines):
    if not lines:
        return []
    lx = Lexer(lines)
    lx.scan_list(stop_rparen=False)
    found = []
    for toks in lx.streams:
        m = len(toks)
        idx = 0
        while idx < m:
            kind, _, pipe_li, _ = toks[idx]
            idx += 1
            if kind != 'PIPE':
                continue
            j = idx
            while j < m and (toks[j][0] in ('NL', 'LPAREN') or (toks[j][0] == 'KW' and toks[j][1] in ('{', '!'))):
                j += 1
            words = []
            end_li = pipe_li
            while j < m and toks[j][0] in ('WORD', 'REDIR'):
                if toks[j][0] == 'WORD':
                    words.append(toks[j][1])
                end_li = max(end_li, toks[j][3])
                j += 1
            rem = strip_wrappers(words)
            if not rem or os.path.basename(rem[0]) not in GREPS:
                continue
            if not quiet(rem[1:]):
                continue
            if any('grep-q-ok' in lines[k][2] for k in range(pipe_li, min(end_li + 1, len(lines)))):
                continue
            lineno, _, orig = lines[pipe_li]
            found.append((lineno, f'{rel}:{lineno}:{orig.strip()}'))
    found.sort(key=lambda x: x[0])
    return [h for _, h in found]


def scan_file(path):
    rel = path.replace(os.sep, '/')
    with open(path, errors='replace') as f:
        raw = f.readlines()
    yaml = rel.startswith('.github/workflows/')
    always = yaml or rel.startswith(('smokes/lib/', 'smokes/parity/lib/'))
    if not always and not any('pipefail' in l for l in raw):
        return []
    if yaml:
        hits = []
        for sc in yaml_scripts(raw):
            hits.extend(check_script(rel, sc))
        return hits
    lines = [(no, l.rstrip('\n'), l.rstrip('\n')) for no, l in enumerate(raw, 1)]
    return check_script(rel, lines)


bad = []
for p in sys.argv[1:]:
    bad.extend(scan_file(p))
for h in bad:
    print(h)
sys.exit(1 if bad else 0)
PY
}

candidates() {
	git ls-files -- '*.sh' 'bin/*' 'docker/bin/*' 'smokes/lib/*' 'smokes/parity/lib/*' '.github/workflows/*.yml' '.github/workflows/*.yaml' |
		while IFS= read -r f; do
			[[ -f "$f" ]] || continue
			case "$f" in
			*.sh | smokes/lib/* | smokes/parity/lib/* | .github/workflows/*) echo "$f" ;;
			*) head -c 64 "$f" | grep -E '^#!.*(ba|z|k)?sh' >/dev/null && echo "$f" ;;
			esac
		done
}

self_test() {
	local tmp rc=0 i
	tmp="$(mktemp -d)"
	local -a bad=(
		'foo | grep -qx bar'
		'foo | grep -E -q bar || true'
		'foo | egrep -q bar'
		'foo | fgrep -q bar'
		'foo |& grep -q bar'
		'foo | LC_ALL=C grep -q bar'
		'foo | env LC_ALL=C grep -q bar'
		'foo | sudo grep -q bar'
		'foo | sudo -u root grep -q bar'
		'foo | time grep -q bar'
		'foo | time -p grep -q bar'
		'foo | command grep -q bar'
		'foo | command -p grep -q bar'
		'foo | nice grep -q bar'
		'foo | nice -n 10 grep -q bar'
		'foo | nohup grep -q bar'
		'foo | ( grep -q bar )'
		'foo | (grep -q bar)'
		'foo | { grep -q bar; }'
		'((echo a; echo b) | grep -q a)'
		'x="$((echo a; echo b) | grep -q a)"'
		'(( i++ )); (( 1 << EOF )); foo | grep -q bar'
		'foo | grep -A 1 -q bar'
		'foo | grep --max-count=1 -q bar'
		'foo | grep -e x -q'
		'foo | grep --regexp x -q'
		"foo | grep 'x' -q"
		'foo | grep -m1 -q bar'
		'foo | grep --quiet bar'
		'foo | grep --silent bar'
		'x="$(foo | grep -q bar && echo y)"'
		'x=`foo | grep -q bar`'
		'y="$( [[ $x =~ ([[:space:]]|foo) ]] && tr -d '\''"'\'' <<<"$x" )"; foo | grep -q bar'
		$'foo |\n\tgrep -q bar'
		$'foo |\n\n\t# comment\n\tgrep -q bar'
		$'foo |&\n\tgrep -q bar'
		$'foo \\\n\t| grep -q bar'
		$'foo | grep -x \\\n\t-q bar'
		$'cat <<EOF |\nbody line\nEOF\n\tgrep -q bar'
	)
	local -a good=(
		'foo | grep -x bar >/dev/null'
		'grep -q bar <<<"$X"'
		'foo || grep -q bar file'
		$'foo ||\n\tgrep -q bar file'
		'# foo | grep -q bar'
		'foo | grep -q bar # grep-q-ok'
		're="a\\| grep -q"'
		'echo "a | grep -q b"'
		"echo 'a | grep -q b'"
		'printf "%s\n" "x|grep -q y"'
		'a="x \"| grep -q\" y"'
		$'msg="line 1\n| grep -q bar\nline 3"'
		$'msg=\'line 1\n| grep -q bar\nline 3\''
		$'cat <<EOF\nfoo | grep -q bar\nEOF'
		$'cat <<\'EOF\'\nfoo | grep -q bar\nEOF'
		$'cat <<-EOF\n\tfoo | grep -q bar\n\tEOF'
		'foo | grep -e -q bar >/dev/null'
		'foo | grep --regexp -q x >/dev/null'
		'foo | grep -- -q >/dev/null'
		'foo | grep -s bar >/dev/null 2>&1'
		'foo | sed -n p # then | grep -q x'
		$'foo |\n\tgrep -q bar # grep-q-ok'
		$'foo |\n\n\tgrep -q bar # grep-q-ok'
		'grep -q bar file | true'
		'[[ $x =~ ^(foo|grep)$ ]]'
		'y="$( [[ $x =~ ([[:space:]]|foo) ]] && tr -d '\''"'\'' <<<"$x" )"; echo "safe | grep -q literal"'
		'(( i++ )); (( (a | b) << 1 )); z=$(( (1 + 2) * 3 ))'
		'foo | command -v grep -q >/dev/null'
		'case "$x" in a|grep) echo ok ;; esac'
	)
	for i in "${!bad[@]}"; do
		printf '#!/usr/bin/env bash\nset -euo pipefail\n%s\n' "${bad[$i]}" >"$tmp/bad-$i.sh"
		scan "$tmp/bad-$i.sh" >/dev/null && { echo "FAIL self-test: not flagged: ${bad[$i]}" >&2; rc=1; }
	done
	for i in "${!good[@]}"; do
		printf '#!/usr/bin/env bash\nset -euo pipefail\n%s\n' "${good[$i]}" >"$tmp/good-$i.sh"
		scan "$tmp/good-$i.sh" || { echo "FAIL self-test: flagged: ${good[$i]}" >&2; rc=1; }
	done

	printf '#!/usr/bin/env bash\nfoo | grep -q bar\n' >"$tmp/no-pipefail.sh"
	scan "$tmp/no-pipefail.sh" || { echo "FAIL self-test: file without pipefail flagged" >&2; rc=1; }

	mkdir -p "$tmp/smokes/lib" "$tmp/smokes/parity/lib" "$tmp/.github/workflows"
	printf 'helper() { foo | grep -q bar; }\n' >"$tmp/smokes/lib/helper.sh"
	(cd "$tmp" && scan smokes/lib/helper.sh >/dev/null) && { echo "FAIL self-test: smokes/lib without pipefail not flagged" >&2; rc=1; }
	printf 'phelper() { foo | grep -q bar; }\n' >"$tmp/smokes/parity/lib/phelper.sh"
	(cd "$tmp" && scan smokes/parity/lib/phelper.sh >/dev/null) && { echo "FAIL self-test: smokes/parity/lib without pipefail not flagged" >&2; rc=1; }
	printf 'jobs:\n  a:\n    steps:\n      - run: git diff --name-only | grep -qE x\n' >"$tmp/.github/workflows/w.yml"
	(cd "$tmp" && scan .github/workflows/w.yml >/dev/null) && { echo "FAIL self-test: workflow -qE not flagged" >&2; rc=1; }
	printf 'jobs:\n  a:\n    steps:\n      - run: "git diff \\"$BASE\\" | grep -qE x" # trailing yaml comment\n' >"$tmp/.github/workflows/wdq.yml"
	(cd "$tmp" && scan .github/workflows/wdq.yml >/dev/null) && { echo "FAIL self-test: workflow double-quoted run not flagged" >&2; rc=1; }
	printf 'jobs:\n  a:\n    steps:\n      - run: "echo \\"a | grep -q b\\"" # trailing yaml comment\n      - run: "git diff \\"$BASE\\" | grep -qE x" # grep-q-ok\n' >"$tmp/.github/workflows/wdq-good.yml"
	(cd "$tmp" && scan .github/workflows/wdq-good.yml) || { echo "FAIL self-test: workflow double-quoted safe/opt-out flagged" >&2; rc=1; }
	printf 'jobs:\n  a:\n    steps:\n      - run: |\n          grep -q x file\n' >"$tmp/.github/workflows/block.yml"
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
