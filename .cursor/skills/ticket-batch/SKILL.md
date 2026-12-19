---
name: ticket-batch
description: >-
  Orchestrate a batch of GitHub tickets with cheaper subagents, one worktree
  and PR per ticket, an acceptance-criteria review, and a batch branch for
  joint testing. Use when the user asks to bulk-process development, work
  through several tickets, run a ticket batch, or orchestrate agents across
  a set of issues.
---

# Ticket batch

You are the orchestrator. You do not implement tickets in this session. Workers edit code. A different agent reviews.

Invoking this skill approves, for the tickets named in this turn: branch, commit, push, open a PR per ticket, and push a `batch/` branch. It does not approve merging to the default branch, marking tickets done, or creating resources in a real AWS account.

## Stop line

Each ticket ends as an open PR. Passing tickets merge into `batch/<date-or-name>` so they can be tested together. Orchestrator resolves ordinary conflicts (union / child-supersedes-parent); “not my problem” / leave-off-batch is not allowed. Ask only when a conflict is genuinely unsafe to union. Nothing merges to the default branch until the user says so in a later turn.

## 1. Scope

Take only what this turn names: issue numbers, an epic's sub-issues, or one board column (`backlog`, `designing`, `in-progress`). Do not pull a whole board.

If an issue is assigned to someone other than `gh api user -q .login`, skip it and say so.

Read the repo workflow before spawning anyone: `AGENTS.md`, `.cursor/rules/`, and the header of any `bin/board-status.sh` and `docs/gap-check.md`. Obey that flow. Do not invent statuses or scripts the repo does not have.

## 2. Models

**Always `model: "inherit"`** for implement and review workers (and any other Task launch from this skill). Do not pick Claude / Grok / Gemini / GPT / Muse / “Other Models” slugs — the user routes via Auto / Cursor default only.

Scout remains `explore` with no model argument.

One acceptance reviewer per PR. Do not launch Bugbot.

## 3. Isolate

Default is local git worktrees. Use a cloud subagent only when the user says cloud (`environment: "cloud"`, `cloud_base_branch` = the default branch). Do not set cloud otherwise.

Local setup, from the repo root:

```bash
git fetch origin
BASE=$(git symbolic-ref --short refs/remotes/origin/HEAD | sed 's@^origin/@@')
DATE=$(date +%F)
git worktree add -b "feature/<issue>-<slug>" "../<repo>-wt-<issue>" "origin/$BASE"
```

`<repo>` is the directory name. Slug is a few words from the issue title. If the branch or worktree already exists, stop that ticket and report it.

Cap parallel **code** workers higher if the user asks (e.g. 6). Tickets that will edit the same files still run one after another.

**LocalEmu / Docker / Playwright cost (required — prevents host OOM):**
- At most **one** `awsl-wt-*` LocalEmu stack on the machine at a time (`BATCH_MAX_LOCALEMU_STACKS=1`). Code / OD / docs workers may still run in parallel **without** bringing stacks up.
- Bring LocalEmu up only through the gate: `./bin/batch-resource-gate.sh up --timeout 120 -- ./bin/stackwrangler up --force` (one `flock` shared by all worktrees, so two workers never both see a free slot; waits on `check --need-up`, exit 3 on timeout naming the holder). Do not run `check` then `stackwrangler up` separately. On exit 3: `./bin/batch-resource-gate.sh down-others`, or skip live tests and say so — do **not** force another stack.
- After the ticket’s smokes/e2e finish (pass or fail): `./bin/stackwrangler down` in that worktree (or `docker compose -p <project> down`). Do **not** leave stacks running for the next agent. Orchestrator may run `./bin/batch-resource-gate.sh down-others` between Docker-using tickets.
- Never KEEP a stack overnight across the wave. Unique ports are fine; abandoned stacks are not.

**Park when gated (required — don’t serialize the whole wave on one smoke):**
- Cap gate waits at **~2 minutes** (a few short polls). If still refused: **park** that ticket — push code + smoke scripts, comment on the PR that live LocalEmu is deferred, return. Do **not** sit in 10–40× sleep loops.
- Orchestrator: when a worker parks (or is mid must-fix waiting on the gate), **start or continue other tickets** (code/OD/docs, or the next wave). Resume the parked worker when `batch-resource-gate.sh check --need-up` would pass (holder finished / stack torn down).
- Prefer overlapping: one Docker-using ticket on the gate + N code-only workers. Never idle the wave because one ticket is blocked.

Launch workers with the Task tool: `subagent_type: "generalPurpose"`, `run_in_background: true`, the tier's model, and the worker prompt below. Do not invent Task parameters. After the wave is launched, end the turn. Continue when a worker finishes. Do not poll.

## 4. Worker prompt

Fill this in. The worker does not see this skill.

```
Work only in <absolute worktree path>. Every shell command uses that working directory. Every file path is absolute under that worktree. Do not touch the parent checkout.

Issue: #<n>
<title and body, verbatim>

Repo rules to follow (from AGENTS.md and the board docs):
- Branch is feature/<issue>-<slug> (already exists if continuing). Base is origin/<base> — rebase onto it before finishing if the branch is behind.
- If an open PR already exists for this branch, update that PR; do not open a duplicate.
- Web UI / console tickets: Open Design first. Set board to `designing`, run `./bin/od-design-run.sh --issue <n> "…"`, use theme grey-rose under `design/` (historic dir names — #421), prefer skill `web-clone` when the screen exists in real AWS (read-only screenshots OK). Land mocks under the console design folder before React. Unwired controls: `disabled` + `title="To implement"` (+ Debt only if cut gate matches; see anti-debt-loop). Never-ship controls: omit. No enabled no-ops. Only then `export STACKWRANGLER_AGENT=cursor-batch-<slug>; ./bin/board-status.sh in-progress <n>` (Project field Agent — no per-agent labels; AWSBOX_AGENT still works as fallback). Non-UI tickets start at in-progress the same way.
- Move the board to in-progress before code edits (after designing when UI), and to in-review when the PR is open/updated, using only the repo's script. If bin/board-tracker.tsv has a row for this issue, set that row's expected status to match. Do not run board-audit --apply.
- Do not mark the ticket done.
- Run the tests the ticket and the repo docs require. **Bring the stack up** for LocalEmu smoke / console e2e with `./bin/batch-resource-gate.sh up --timeout 120 -- ./bin/stackwrangler up --force` (never a bare `stackwrangler up`). If it exits 3 (gate still refused after ~2 min): **park** — push work, comment that live smoke is deferred, return (orchestrator will resume when the gate frees). Do not sleep-loop for tens of minutes. **After** live tests: `./bin/stackwrangler down` even on failure. If a gap-check script exists, run ./bin/gap-check.sh <n>. Prefer absorbing small additive gaps into this PR; otherwise file scored Debt (pillar + Impact/Effort; release label only if cut gate matches — never auto CURRENT_RELEASE).
- **Prove coverage (keep % high):** run `./bin/coverage-report.sh` before finishing (and paste overall + matrix/paths/free-ci lines on the PR). Update `docs/smoke-matrix.md` + `docs/test-paths.md` for every new path. Prefer absorbing smokes that flip `no`/`missing`/`debt` cells or catalogue free `aws-parity-*` into `free-ci` over catalogue width. Do **not** leave a new applicable matrix cell as `no` without a Debt link. Overall % must not drop versus `origin/<base>` without absorbing or filing Debt for each new gap (`./bin/coverage-report.sh --gaps`).
- Commit with a short message about why. No Co-authored-by or agent attribution.
- Push and open a PR against <base>. Body includes Closes #<n> and the test plan. Do not merge.

No writes to a real AWS account. Local emulators only. At most one LocalEmu stack machine-wide; always tear down when done.

Never touch the parent/primary checkout. Never `git clean -fdx` / `git clean -x` (wipes `.git/info/exclude` paths such as maintainer `local-only-notes/`). Do not add private folders to the public `.gitignore`.

Return: branch, PR URL, commands you ran and their results, files touched, gap-check result, coverage-report overall % (and whether it rose/held/dropped vs base), anything you did not finish.
```

## 5. Review

After a worker's PR exists, launch one fresh `generalPurpose` agent to review it. It reads the acceptance criteria and also reviews security, correctness, quality, tests, duplicate code, and reuse. Use the review-tier model. Read [review-prompt.md](review-prompt.md) and pass that prompt. Background is fine.

The prompt contains the PR number and the issue number only. The reviewer loads the issue with `gh issue view` itself. Do not include the worker's prompt, its summary, or why it built the change that way.

Findings are `must-fix`, `potential-follow-up`, or `note`. Must-fix means a missed acceptance line, a bug, a security issue, a missing test for this ticket, or duplicate code where a helper already exists. Something real that the acceptance criteria do not require, including future reuse, is a `potential-follow-up`, and only when no open or closed issue already covers it. The reviewer cites the existing issue when one does.

Record every step on the PR with `gh pr comment`. Post the worker's test and gap-check result once the PR exists. Post each review verbatim, labeled `Review — round N/3`, including the implement and review model slugs. Do not paraphrase the review away.

Must-fix goes back to the same worker (`resume` that agent), then a new reviewer runs. Cap three review rounds per ticket. If round 3 still has must-fix items, stop that ticket, leave it off the batch branch, and post this comment:

```
## Review failed 3 times

Left off `batch/<name>`.
Open must-fix items from round 3:

<verbatim must-fix list>
```

You decide each `potential-follow-up`. **Default is fix it in this wave:** absorb into the parent PR when it touches the same files, otherwise file it and spawn a worker for it in the same wave (label it with the batch's cut) when Effort ≤ 2. Do not leave small, real follow-ups in backlog just because they were found mid-wave — the user expects them fixed. File-and-park as Debt only when the gap is real, uncovered, and too big for this wave (Effort ≥ 3, needs design/approval, or needs real AWS spend) — with pillar + `./bin/issue-score.sh` (sets project Status=Backlog on first add) and a release label only if the cut gate matches (`docs/versioning.md`). Never auto-label `$(cat docs/CURRENT_RELEASE)`. If the card was added without `issue-score`, run `./bin/board-status.sh backlog <n>` so it does not sit in **No Status**. Skip when already filed, out of scope, or not worth tracking. Comment: filed as `#N`, absorbed, or skipped. Potential follow-ups do not fail the review and do not block the batch. If a follow-up is wrong behaviour in code that already shipped in a release tag, file it as a defect, not Debt: `defect` + `escaped` + `needs attention` (+ that release's patch label only if high-priority/breaking), with a `## Caused by` section (`docs/versioning.md#defects`). A defect in a ticket's own PR found on the batch branch is fixed on that PR; if it has to be filed instead, label it `defect` + `caught`.

**Anti-debt-loop (required):** Console / create-detail MVP tickets almost always leave AWS chrome as `disabled` + `title="To implement"` (delete, receive, put-targets, tags, Actions, …). Do **not** promote every leftover stub into the open cut. Default those children to **unlabelled backlog** (score Impact/Effort; often Impact ≤ 2). Put a release label on follow-up Debt only when the gap is behaviour mismatch, false-confidence authz, missing smoke for shipped behaviour, or otherwise meets the cut’s Impact gate for a real accuracy/trust problem — not “more console chrome after MVP.” Filing the ticket is fine; stuffing it into `CURRENT_RELEASE` is what creates a perpetual Debt loop. If the open cut already has ~15+ labelled issues, prefer unlabelled unless the gap is clearly cut-critical.

v1 that leaves out an AWS console UI for that service is Debt. Do not skip it as not worth tracking. Title `Debt: <service> console (from #<n>)`. Score + pillar; release label only if Impact ≥ 3 and the cut theme matches — else unlabelled backlog. If `./bin/od-design-run.sh` exists, the debt's designs go through Open Design `web-clone`, not a guessed layout.

Web UI PRs that skipped Open Design / `designing` (no grey-rose mocks under `design/`) are must-fix — send back to designing, do not batch.

Move the board to in-review when the PR is open. Leave it there.

## 6. Batch branch

When the wave's reviews are in:

```bash
git fetch origin
DATE=$(date +%F)
git branch "batch/$DATE" "origin/$BASE"   # or batch/<name> if the user gave one
```

Merge each surviving ticket branch in with `git merge --no-ff`. **Conflicts are the orchestrator's job** — resolve them (prefer **union**: keep both tickets' behaviour, docs/smoke rows, and tracker lines; for stacked child Debts on a parent already on the batch, prefer the child's fuller file when it supersedes the parent surface). Do **not** `merge --abort` and leave the ticket off the batch as a default — “not my problem” is not allowed. Only pause for the user when a conflict is genuinely unsafe to union (say so on the PR with paths + why). Push `batch/…` and do not open a PR from it. When a ticket lands on the batch branch, comment that branch name on its PR.

## 7. Report

```
| Issue | Tier | PR | Review | On batch branch | Coverage Δ |
| #n | implement | url | clean / failed 3 times (logged on PR) | yes / conflict logged on PR | rose / held / dropped (note) |
```

Also print `./bin/coverage-report.sh` on the batch branch tip (overall + three legs). Goal: **keep overall prove-coverage % as high as possible** across the wave — prefer tickets/absorbs that close matrix `no`/`debt`, path `missing`, or free-ci uncatalogued leftovers (#676). The default branch was not merged. Real-AWS parity was not run (needs a later explicit approval — §8).

## 8. Real-AWS parity (later turn only)

After the user says they are happy with the batch (or named tickets) **and** explicitly approves real-AWS spend in that turn:

1. Obey `.cursor/rules/aws-cost-approval.mdc` / `AGENTS.md`: resource types + region, cost **including residuals**, teardown plan, wait for yes if not already given for this plan.
2. Prefer `smokes/parity/aws-parity-*.sh`. Do not invent long-lived resources.
3. **KMS:** reuse fixtures — `alias/sw-parity-fixture-trust-via` (`AWSBOX_PARITY_KMS_KEY_ID`), `alias/sw-parity-fixture-batch10` (`AWSBOX_PARITY_KMS_BATCH_KEY_ID`). No create+7d-delete per run. Prefer `cancel-key-deletion` + alias (with approval) over a new CMK. Cap ~1–2 live fixtures.
4. Local-emulator first when skip flags exist; then real.
5. After: verify teardown; fixture CMKs reused should stay `Enabled`. Report leftovers still billing.
6. Merge / board-done only when the user asks — parity success alone does not merge default.

Invoking this skill for implement/review does **not** approve §8.

## 9. Cleanup (orchestrator owns this)

Do **not** leave worktrees, LocalEmu stacks, or merged heads lying around. Prefer the script:

```bash
./bin/batch-cleanup.sh stacks
./bin/batch-cleanup.sh worktrees --force   # keeps primary + architecture-map / *graph* / *experimental*
./bin/batch-cleanup.sh branches            # merged feature/batch only (add --force for abandoned leftovers)
./bin/batch-cleanup.sh check-primary       # primary clean; local excludes intact
# or: ./bin/batch-cleanup.sh all --force
```

### After each Docker-using ticket
`./bin/stackwrangler down` in that worktree (already in the worker prompt). Orchestrator may also `./bin/batch-cleanup.sh stacks`.

### After the wave (even if not merging yet)
If the user is not continuing the same worktrees next turn: remove finished ticket worktrees (`./bin/batch-cleanup.sh worktrees --force`). Do not grow a pile of `../<repo>-wt-<n>` directories across days.

### Merge + branch cleanup (only when the user asks to merge)

1. Merge with branch delete: `gh pr merge <pr> --merge --delete-branch` (or equivalent after squash/merge).
2. If the remote head remains: `git push origin --delete <branch>`.
3. `./bin/batch-cleanup.sh worktrees --force` + delete local ticket branches (or `./bin/batch-cleanup.sh all --force`).
4. After the batch is on default: delete remote/local `batch/<name>` and every ticket `feature/<n>-*` that has no open PR and is fully merged.
5. `git fetch --prune`. `./bin/batch-cleanup.sh check-primary`. Report what was deleted.

Abandoned tickets (failed review / user drops): close the PR (`gh pr close <pr> --delete-branch` when supported, else close + `git push origin --delete`), then the same cleanup script. Do not leave closed-PR heads on origin.

### Primary checkout hygiene (required)

- Never run `git clean -fdx` / `git clean -x` on the primary (or anywhere). `-x` deletes ignored **and** `.git/info/exclude` paths — that nearly wiped maintainer `local-only-notes/`.
- Never add private maintainer folders to the **public** `.gitignore`. Exclude them only in **`.git/info/exclude`** (local, not committed) or keep them outside the repo.
- Before any `git clean` / hard reset on primary: read `.git/info/exclude` and refuse if the command would remove those paths. Prefer `./bin/batch-cleanup.sh check-primary`.
- Workers: do not touch the parent checkout; do not `git clean` the primary.

Do **not** accumulate merged feature/batch branches or stale worktrees across batches — that is how we get ~100 dead remotes and a dirty detached primary.
