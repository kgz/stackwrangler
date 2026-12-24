# StackWrangler — agent / contributor guidance

Public defaults for agents and contributors. Private maintainer board tooling is **not** required to open a normal PR.

## Local stack

```bash
./bin/stackwrangler up
./bin/stackwrangler console   # http://127.0.0.1:3000
aws --profile local …
```

CLI entry is `./bin/stackwrangler` (`./bin/awsbox` is a one-line shim). Prefer `STACKWRANGLER_*` env vars where documented; some older `AWSBOX_*` names remain as fallbacks.

Smokes: [docs/test-paths.md](docs/test-paths.md) · [docs/smoke-matrix.md](docs/smoke-matrix.md) · [docs/smokes.md](docs/smokes.md). Prove coverage: `./bin/coverage-report.sh` (matrix + paths + free-ci %).

Scenario checks: [.cursor/skills/local-emulator-compare/SKILL.md](.cursor/skills/local-emulator-compare/SKILL.md). When a change touches a service or behaviour, run the matching rows in [docs/local-emulator-compare/](docs/local-emulator-compare/). Those results stay internal and are not published on the docs site.

### Console / API latency budget

Interactive console paths (list/detail/topology fan-out via `/aws-iam`): **≤250ms ideal, ≤500ms hard**. Prefer parallel fan-out, shared SDK clients, fail-fast `maxAttempts`, and skip work when fingerprints are unchanged. Do not add serial N+1 Get* on poll paths — if the account grows past client-side budget, add a server snapshot (Debt) instead of raising the limit.

## Branch / PR

```bash
git checkout main && git pull origin main
git checkout -b feature/<issue>-<short-slug>   # or feature/<short-slug>
```

- Focused change; match existing style
- Run the smokes that cover your area
- PR body: `Closes #<n>` when applicable
- No `Co-authored-by` / agent attribution
- No secrets or real AWS credentials in commits
- After merge (or abandon): delete the head branch on origin + locally, remove the worktree, `git fetch --prune`. Prefer `gh pr merge … --delete-branch`. Do not leave merged `feature/*` / `batch/*` branches on the remote. Batch waves: `./bin/batch-cleanup.sh all --force` (keeps architecture-map / experimental graph worktrees). Never `git clean -fdx` — it deletes `.git/info/exclude` paths (e.g. maintainer `local-only-notes/`); private dirs stay in **local** exclude only, not public `.gitignore`.

## Versioning (pillars + release label + scores)

- **Milestone** = pillar (`Platform`, `Identity & authz`, …) — see [docs/version-plan.md](docs/version-plan.md).
- **Label** = product cut (`v0.0.2` Public, `v0.0.3` Trust, `v0.0.4` Accuracy, `v0.0.5` Security/deps, `v0.0.6` Maturity/testing, `v0.0.7` Dev persistence, `v0.0.8` Escaped local fidelity, `v0.1.0` Org path). Only if theme + Impact gate match — otherwise **no version label**.
- New tickets: pillar + `./bin/issue-score.sh <n> --impact=N --effort=N`. Do **not** auto-label `CURRENT_RELEASE`. Freeze: every new issue needs pillar + scores; version label only if cut gate matches.
- Debt: absorb small gaps in-parent ([docs/gap-check.md](docs/gap-check.md)); else evaluate-and-place.
- Defects (wrong shipped/merged behaviour): labels `defect` + `escaped` (found after a release tag; + `needs attention`; + that release's next patch label, e.g. `v0.0.8`, only if high-priority/breaking) or `caught` (found before release), and a `## Caused by` section (commit link + why it escaped). See [docs/versioning.md](docs/versioning.md#defects).
- Cut a release: `./bin/release-tag.sh vX.Y.Z --next vA.B.C` — only when asked; then `./bin/check-current-release.sh`. See [docs/versioning.md](docs/versioning.md).

## Product north star

`docs/vision.md` — long-term feel (not a ticket).
OpenSpec changes are for **one delivery**; don’t park the whole product vision there.

## Public README

Root `README.md` is product-facing. Keep Board/workflow, Project #8, `/opsx-*`, OD run scripts, and Agent-field docs **here** (and [CONTRIBUTING.md](CONTRIBUTING.md) → this file) — not on the landing page. Product rewrite is #402; status matrix may move to the docs site (#403).

## OpenSpec

- On `main`: `/opsx-propose` → `openspec/changes/<change-name>/`
- Delivery branch: `/opsx-apply` against `tasks.md`
- Grow `openspec/specs/` as shipped behaviour (archive changes separately)

## Open Design (required before web UI)

Any ticket that adds or changes **console / web UI** (`console/`, new service pages, chrome) must go through Open Design **before** React implementation:

1. Theme: grey rose under `design/` (historic directory names — [#421](https://github.com/kgz/stackwrangler/issues/421)). Do not invent a new palette or copy AWS orange / sky blue / smile.
2. Mocks: `./bin/od-design-run.sh --issue <n> "…"`. Prefer skill **web-clone** when the screen exists in real AWS. Read-only AWS console screenshots are allowed; never create/update/delete real resources without explicit approval.
3. **Dead controls:** not wired yet → `disabled` + `title="To implement"` (+ Debt if v1 needs it). Never ship it → omit from the mock. No enabled no-op / toast-only controls.
4. Land mocks under the console design folder in `design/` (or the ticket’s ticket design folder; [#421](https://github.com/kgz/stackwrangler/issues/421)).
5. Then implement against the mocks.

Never raw `curl` for OD runs — always `./bin/od-design-run.sh`.

## Gap check before merge

```bash
./bin/gap-check.sh <n>
```

1. Walk the checklist in `docs/gap-check.md`
2. Prefer **absorbing** small additive gaps into this PR. Otherwise file `Debt: … (from #<n>)` with pillar + Impact/Effort; release label only if cut gate matches (never default `CURRENT_RELEASE`). Tracker row + docs link. Console debt designs use Open Design `web-clone`
3. Run `./bin/coverage-report.sh` — keep overall prove-coverage % high; do not drop % without Debt for each new gap
4. Prefer shipping docs in the PR; if blocked on public docs / screenshot / interaction edge → `Doc: … (from #<n>)` per [docs/docs-catalog.md](docs/docs-catalog.md) (skill `docs-catalog`). User-facing host/ports/Docker copy is **Linux-first** (not WSL-led; #491).
5. Mention new Debt / Doc issues (or “absorbed”) in the PR body

Do **not** treat the parent as finished until gaps are absorbed, ticketed, or explicitly N/A in the PR.

## Verify as the live principal

When you use StackWrangler to check a stack, a policy or a workload, **act as the principal that runs it live**: the CI deploy role for deploys, the task or execution role for workloads. Admin keys skip IAM, so a check run with them can't fail on permissions and proves nothing about them. If an emulator gap forces you to loosen a statement, loosen only that one and say so. See [docs/serverless-stackwrangler.md](docs/serverless-stackwrangler.md#deploy-as-the-deploy-role-admin-keys-skip-iam).

## Maintainers

Maintainers with GitHub **project** access may use `bin/board-status.sh` / `bin/board-tracker.tsv` / `bin/issue-score.sh`. Board lifecycle: **Backlog** → **Designing** → **In progress** → **In review** → **Done** (`ready` aliases to backlog). That loop is optional for external contributors (private board; clone ≠ project access). Repo-specific values and extras for the maintainer's global `ticket-batch` / `release-version` skills live in [.cursor/workflow.md](.cursor/workflow.md).

## Code scanning / CodeQL (emulator false positives)

StackWrangler is a **local AWS emulator**. Many CodeQL / Dependabot / secret-scan hits are expected noise, not ship-blockers. **Do not auto-file an issue or “fix” every red alert.** Triage first; see [.cursor/rules/codeql-emulator-triage.mdc](.cursor/rules/codeql-emulator-triage.mdc) and [docs/code-scanning.md](docs/code-scanning.md).

Quick filter:

| Usually dismiss / wontfix | Usually real |
|-----------------------------|----------------|
| Bind `0.0.0.0` / `''` in `localemu-patches/` (listeners, DNS, SFTP, ELB) | Trust-boundary leak: real AWS / host secrets / unexpected network escape |
| Clear-text local secrets meta / debug logs of ARNs or flags (not values) | Logging or persisting **real** credential *values* outside the local data dir |
| `design/**`, `examples/**` probes (SSRF/XSS in mocks or smoke Lambdas) | Production `console/` sinks that interpret untrusted HTML/URLs unsafely |
| Name-confused “secret” variables that are ARNs/ids | Actual secret material in logs, images, or public docs |

Config already `paths-ignore`s design/examples ([.github/codeql/codeql-config.yml](.github/codeql/codeql-config.yml)). Prefer dismiss-with-reason over noisy tickets.

---

# Real AWS cost — ask first

**Never** create, update, or leave running resources in a **real** AWS account without the user **explicitly approving that action in the current turn**.

Full residual checklist + **KMS fixture reuse** (don’t stack `create-key`+7d-delete): `.cursor/rules/aws-cost-approval.mdc`. Parity defaults: `alias/sw-parity-fixture-trust-via`, `alias/sw-parity-fixture-batch10`.

## Allowed without asking

- **Local** StackWrangler / LocalEmu / SeaweedFS / Docker
- **Read-only** on real AWS when already authenticated (list/describe/screenshot) — no Create / Update / Delete / purchase
