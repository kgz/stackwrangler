# Workflow config — stackwrangler

Read by the maintainer's global `ticket-batch` / `release-version` skills and `board-workflow` rule (`~/.cursor/`). External contributors don't need this file; see `AGENTS.md`.

## Config

| Key | Value |
|-----|-------|
| repo | `kgz/stackwrangler` (local checkout `awsl`) |
| base | `main` |
| board | Project #8 `stackWrangler` (private; owner `kgz`) |
| agent_env | `STACKWRANGLER_AGENT` (legacy fallback `AWSBOX_AGENT`) |
| agent_prefix | `cursor-batch-` (Debt / follow-up batches: `cursor-batch-debt`; docs: `cursor-batch-docs`) |
| worktree | `../awsl-wt-<issue>` |
| board_script | `./bin/board-status.sh` (`ready` aliases to backlog; the Ready column was removed, so don't recreate it) |
| score_script | `./bin/issue-score.sh` |
| tracker | `bin/board-tracker.tsv` |
| gap_check | `./bin/gap-check.sh <n>` + `./bin/coverage-report.sh` |
| gap_rubric | `docs/gap-check.md` |
| tests | smokes per `docs/smokes.md` / `docs/test-paths.md`; console e2e `./bin/e2e.sh` |
| design | `./bin/od-design-run.sh --issue <n> "…"`; grey-rose theme under `design/` (historic dir names, #421); prefer skill **web-clone** when the screen exists in real AWS; mocks under the console design folder |
| versioning | `docs/versioning.md` |
| version_plan | `docs/version-plan.md` |
| current_release | `docs/CURRENT_RELEASE` |
| release_cmd | `./bin/release-tag.sh vX.Y.Z --next vA.B.C` then `./bin/check-current-release.sh` |
| cleanup | `./bin/batch-cleanup.sh all --force` (keeps primary + architecture-map / `*graph*` / `*experimental*` worktrees) |

## ticket-batch extras

### LocalEmu / Docker / Playwright (prevents host OOM)

- At most **one** `awsl-wt-*` LocalEmu stack on the machine at a time (`BATCH_MAX_LOCALEMU_STACKS=1`). Code, OD, and docs workers may run in parallel as long as they don't bring a stack up.
- Bring LocalEmu up only through the gate: `./bin/batch-resource-gate.sh up --timeout 120 -- ./bin/stackwrangler up --force`. Never a bare `stackwrangler up`, and never `check` followed by `up` separately. On exit 3, run `./bin/batch-resource-gate.sh down-others`, or park (push the work, comment that live smoke is deferred) rather than forcing another stack.
- After live tests, pass or fail, run `./bin/stackwrangler down` in that worktree. Never keep a stack across the wave. The orchestrator may run `./bin/batch-resource-gate.sh down-others` or `./bin/batch-cleanup.sh stacks` between Docker-using tickets.

### Prove coverage (keep % high)

- Workers run `./bin/coverage-report.sh` before finishing and paste the overall, matrix, paths, and free-ci lines on the PR.
- Update `docs/smoke-matrix.md` and `docs/test-paths.md` for every new path. Prefer absorbing smokes that flip `no`/`missing`/`debt` cells, or that move free `aws-parity-*` into `free-ci`. Never leave a new applicable matrix cell as `no` without a Debt link.
- The overall % must not drop versus `origin/main` without absorbing or filing Debt for each new gap (`./bin/coverage-report.sh --gaps`).
- Report: add a `Coverage Δ` column (rose / held / dropped), and print `./bin/coverage-report.sh` on the batch tip.

### Console / UI

- Web UI goes through `designing` → OD grey-rose mocks under `design/` → React. Unwired controls are `disabled` + `title="To implement"`.
- A v1 that leaves out an AWS console UI for that service is Debt: `Debt: <service> console (from #<n>)`. Its designs go through OD `web-clone`.
- Anti-debt-loop: console create/detail MVP leftovers (delete, receive, put-targets, tags, Actions, …) default to **unlabelled backlog**, often Impact ≤ 2. If the open cut already has ~15+ labelled issues, prefer leaving new ones unlabelled.
- User-facing host/ports/Docker copy is **Linux-first**, not WSL-led (#491).

### Real AWS

- Workers make **no writes** to a real AWS account; they use local emulators only. Read-only AWS console screenshots are OK.
- Real-AWS parity happens only in a **later turn**, after the user is happy with the batch **and** explicitly approves spend for that plan:
  1. Follow `.cursor/rules/aws-cost-approval.mdc`: list resource types and region, cost including residuals, and a teardown plan.
  2. Prefer `smokes/parity/aws-parity-*.sh`; local-emulator first when skip flags exist.
  3. KMS: reuse the fixtures `alias/sw-parity-fixture-trust-via` (`AWSBOX_PARITY_KMS_KEY_ID`) and `alias/sw-parity-fixture-batch10` (`AWSBOX_PARITY_KMS_BATCH_KEY_ID`). Never create a key plus a 7-day delete per run.
  4. Afterwards, verify teardown and report anything still billing. A parity success alone doesn't merge `main`.

### Primary checkout hygiene

- Maintainer `local-only-notes/` lives in `.git/info/exclude`. Never `git clean -x`, and check with `./bin/batch-cleanup.sh check-primary`.

### Reviewer extras

- User-facing docs, CLI, README, or docs-site copy that leads with WSL as the host assumption is must-fix (#491).
- A failing GitGuardian or other secret scan is must-fix for a real secret. For a clear false positive, put it under note with file and line.
- Failing CodeQL on local-emulator-by-design patterns (binding `0.0.0.0` in `localemu-patches/`, design/examples probes, ARN-not-value "secret" logs) is a **note**; see `docs/code-scanning.md` and `.cursor/rules/codeql-emulator-triage.mdc`.
- A PR that adds shipped behaviour without `docs/smoke-matrix.md` and `docs/test-paths.md` rows is must-fix. So is a coverage % drop without Debt links.

## release-version extras

### Cuts

| Label | Theme | Gate |
|-------|-------|------|
| `v0.0.2` | Public | `public-ready` / blocks public |
| `v0.0.3` | Trust | Impact ≥ 4 core bug/authz |
| `v0.0.4` | Accuracy | Impact ≥ 3 core debt/docs |
| `v0.0.5` | Security / deps | Dependabot / lockfile; Impact ≥ 3 product (≥ 2 examples) |
| `v0.0.6` | Maturity / testing | smoke/parity/proof Impact ≥ 3; CI/docs ≥ 2 |
| `v0.0.7` | Dev persistence / local fidelity | Impact ≥ 4 restore/dev-mode/fidelity |
| `v0.0.8` | Escaped local fidelity | Impact ≥ 4 restore/ELB/ECS/TLS |
| `v0.1.0` | Org path | path-critical |
| `v0.1.4` | Core Mode | path-critical + related persist/prove |
| `v0.1.5` | Console create/detail | shipped console depth (Impact ≥ 2) |
| `v0.1.6` | Lambda / ESM / APIGW | compute + API fidelity |
| `v0.1.7` | Networking polish | ELB / SG / R53 / ACM |
| `v0.1.8` | WAF / Firewall edge | edge cluster (score first) |
| `v0.1.9` | Architecture map / topology | Impact ≥ 3 map/reachability (≥ 4 Trace Path / hairpin) |
| `v1.0.0` | Hosting-company ready | Dependabot lane, CI build guards, `high-focus` Debt |
| `v1.0.1` | Hosting-company patch | Escaped defects + cut hygiene |

`v1.0.0` is open (`CURRENT_RELEASE`). After it ships, open `v1.0.1` with a fresh hygiene inventory. Don't cut **Public** while open Impact ≥ 5 core trust bugs are unwaived.

### Changelog (required before or with the tag)

1. Add `## vX.Y.Z — <Theme> (YYYY-MM-DD)` at the top of `docs-site/guide/changelog.md`, with a theme blurb, grouped highlights with issue links, and an **Install this cut** section (full GHCR `docker run … up` using `:vX.Y.Z`; note that one `up` starts the APIs, profile `local`, and the console on `:3000`; optional digest pin plus the thin Release CLI asset).
2. Keep the **Changelog** nav entry → `/guide/changelog` in `docs-site/.vitepress/config.mts`.
3. Land it on `main` before or in the same ship window as the tag.

### After the tag

- Align the GitHub Release body with the docs changelog (use `gh api` PATCH if `gh release edit` is unavailable).
- Confirm the GHCR publish and the Release asset `install/stackwrangler`. Re-run `workflow_dispatch` publish-images if the CLI asset was skipped.
- `./bin/check-current-release.sh` must pass.
- Add `-label:vX.Y.Z` for the new cut to the **No version** board view filter.

### Cut hygiene (every cut, including patches)

Before or alongside theme ticket selection, inventory and ticket code scanning and Dependabot:

```bash
gh api "repos/kgz/stackwrangler/code-scanning/alerts?state=open&per_page=100" \
  --jq '.[]|{number,rule:.rule.id,severity:.rule.severity,path:.most_recent_instance.location.path}'
gh api "repos/kgz/stackwrangler/dependabot/alerts?state=open&per_page=100" \
  --jq '[.[]|{number,pkg:.security_vulnerability.package.name,severity:.security_vulnerability.severity}]|group_by(.pkg)|.[]|{pkg:.[0].pkg,n:length,sev:([.[].severity]|unique)}'
gh pr list --search "author:app/dependabot" --state open --limit 50
```

- Emulator false positive or by-design finding → **dismiss** the alert with a reason (see `docs/code-scanning.md`); no ticket.
- Safe fix or reachable CVE → fold it into `Hygiene: code scanning for <cut>` / `Hygiene: Dependabot for <cut>` (Platform pillar, Impact ≥ 3, labelled with the cut).
- Breaking major or purpose-breaking bump → its own ticket, or a documented `dependabot.yml` ignore.
- Patch cuts: the ship bar is escaped defects **plus** a fresh hygiene inventory.

## board extras

- Only use the Project #8 board from this repo. Public repo guidance (`AGENTS.md`, in-repo rules) never contains the Project URL.
- Web UI / console tickets start in **designing** (also set by `./bin/od-design-run.sh --issue <n>`).
- Scripts: `bin/board-status.sh`, `bin/issue-score.sh`, `bin/board-tracker.tsv`, `bin/board-audit.sh`, `bin/setup-github-board.sh` (adds open issues to Backlog).
