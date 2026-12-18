---
name: release-version
description: >-
  Product release labels, git tags, and the cut loop (ship cut → publish →
  re-evaluate next) for awsbox/stackwrangler. Use when creating tickets with a
  release label, cutting a semver release, tagging vX.Y.Z, updating
  CURRENT_RELEASE / versioning docs / docs-site changelog, or asking what to
  do after a cut ships.
---

# Release versioning

**Pillars** (milestones: `Platform`, `Identity & authz`, …) are categories.  
**Product cuts** are **labels + git tags** (`v0.0.2` Public, `v0.0.3` Trust, …).

Canonical docs: `docs/versioning.md`, `docs/version-plan.md`, `docs/CURRENT_RELEASE`, docs-site changelog `docs-site/guide/changelog.md`.

## Development loop (cut → publish → re-evaluate)

Do **not** pre-label three versions ahead and grind forever. One open cut at a time:

### 1. Execute the current cut

1. Work the Project #8 view for `$(cat docs/CURRENT_RELEASE)` (or the cut the user named).
2. Order: Impact ↓, Effort ↑ (`./bin/issue-score.sh` / board fields).
3. Ship → merge PR → `./bin/board-status.sh done <n>` → **delete the head branch** (remote + local) and remove the worktree if any. See [Branch & PR cleanup](#branch--pr-cleanup).
4. New gaps: absorb if small (`docs/gap-check.md`); else score + pillar; **release label only if this cut’s gate matches**. Never dump unrelated Debt onto the active cut.

### 2. Publish when the theme is done

Cut’s theme actually finished (or residuals explicitly waived). **Only when the user asks.**

#### Changelog (required before / with the tag)

Ship a docs-site entry for the cut — do not leave GitHub Release as the only notes.

1. Edit **`docs-site/guide/changelog.md`**: add `## vX.Y.Z — <Theme> (YYYY-MM-DD)` at the top (newest first). Include:
   - Short theme blurb
   - Grouped highlights (install/platform, identity, console, fidelity, …) with issue links
   - **Install this cut** — full GHCR `docker run … up` using **`:vX.Y.Z`** (not only `:latest`); note that one `up` starts APIs + profile `local` + **console web app** on `:3000`; optional digest pin + thin Release CLI asset
   - Link related examples (e.g. Terraform tour) when they exist
2. Keep nav/sidebar **Changelog** → `/guide/changelog` in `docs-site/.vitepress/config.mts` (already wired; restore if removed).
3. Link the cut from `docs-site/guide/completeness.md` / getting-started only if useful — do not duplicate the whole entry.
4. Land the changelog (and any install copy tweaks) on **`main` before or in the same ship window as the tag** so Pages deploys the notes with the release.

#### Tag + GitHub Release

```bash
./bin/release-tag.sh vX.Y.Z --next vX.Y.Z+1
./bin/check-current-release.sh
```

That tags `origin/main` (or `--sha`), creates the GitHub Release, ensures labels exist, and writes `docs/CURRENT_RELEASE` to **`--next`** (required — never leave CURRENT pointing at the shipped tag).

5. **Align Release body** with the docs changelog (same install one-liner + highlights). Prefer `gh api` PATCH of the release if `gh release edit` is unavailable.
6. Confirm GHCR publish + Release asset `install/stackwrangler` (re-upload / `workflow_dispatch` publish-images if the tag-push job skipped the CLI asset).
7. Mark the shipped cut in `docs/version-plan.md`; strip leftover `label:<shipped>` from open issues; commit the `CURRENT_RELEASE` / plan bump. `./bin/check-current-release.sh` must pass.

Do not cut **Public** while open Impact ≥ 5 core trust bugs are unwaived.

After publish, that cut’s board view should be empty (or only waived leftovers).

### 3. Re-evaluate the next cut(s)

1. Confirm the next theme still matches [version-plan.md](docs/version-plan.md) (Public → Trust → Accuracy → Security/deps → Maturity/testing → Org path).
2. **Cut hygiene (required — every cut, including patches):** inventory and ticket Code scanning + Dependabot for this cut. See [Cut hygiene](#cut-hygiene-every-cut). Do this **before** or **with** theme ticket selection — not as leftover after ship.
3. From **No version** / **Unscored**, pull issues that now match that cut’s **theme + Impact gate**; add the next label + scores.
4. Leave everything else **unlabelled** (milestone only).
5. Ensure the board view for the new cut exists (filter `label:vX.Y.Z`, sort Impact ↓ Effort ↑). Create label + view together if opening a cut that was parked. Views are scriptable: `createProjectV2View` (name, `BOARD_LAYOUT`) then `updateProjectV2View` (`filter`); the API can't set sort, so set Impact ↓ / Effort ↑ in the UI. Also add `-label:vX.Y.Z` to the **No version** view filter.
6. Set work focus to the new `CURRENT_RELEASE` view and return to step 1.

Soft WIP: if a cut grows past ~15 open labelled issues, deliberate demote pass — lowest Impact then highest Effort → next cut or unlabelled. Never auto-displace on Debt create. Hygiene tickets stay on the cut (they are the floor, not demotion fodder).

## Cut hygiene (every cut)

Every product cut (theme **or** patch `vX.Y.Z+1`) must clear or consciously waive open **code scanning** and **Dependabot** noise. Do not wait for a dedicated “Security / deps” cut.

### Inventory (run when opening / re-evaluating a cut)

```bash
# CodeQL / code-scanning (open)
gh api "repos/kgz/stackwrangler/code-scanning/alerts?state=open&per_page=100" \
  --jq '.[]|{number,rule:.rule.id,severity:.rule.severity,path:.most_recent_instance.location.path}'

# Dependabot alerts (open)
gh api "repos/kgz/stackwrangler/dependabot/alerts?state=open&per_page=100" \
  --jq '[.[]|{number,pkg:.security_vulnerability.package.name,severity:.security_vulnerability.severity}]|group_by(.pkg)|.[]|{pkg:.[0].pkg,n:length,sev:([.[].severity]|unique)}'

# Open Dependabot PRs
gh pr list --search "author:app/dependabot" --state open --limit 50
```

Also skim Actions → Code scanning / Dependabot UI for anything the API truncates.

### Triage → tickets

Follow [docs/code-scanning.md](../../../docs/code-scanning.md) and [.cursor/rules/codeql-emulator-triage.mdc](../../rules/codeql-emulator-triage.mdc). Outcomes:

| Bucket | Action |
|--------|--------|
| Emulator false positive / by-design / name-confusion | **Dismiss** on the alert with reason (+ link the doc). No ticket pile. |
| Safe fix or reachable CVE / real quality in shipped paths | Fold into that cut’s hygiene ticket(s) and **fix in-cut** (fast-track). |
| Breaking major / purpose-breaking bump (e.g. TypeScript 7 breaks `tsc -b`; serverless 3→4 in the v3 example) | **Own ticket** (or documented `dependabot.yml` ignore) with the cut label — do **not** sneak into a silent hygiene PR. |

**Grouping (prefer few tickets, not one alert = one issue):**

- `Hygiene: code scanning for <cut>` — Platform pillar; Impact ≥ 3; Effort by volume. One ticket covers dismissals + real fixes for that cut’s open alerts (split security vs quality only if the PR would be unreviewable).
- `Hygiene: Dependabot for <cut>` — Platform pillar; same scoring. Land safe bumps; close/supersede with reason; keep ignore rules honest.

Label both with the **cut being opened** (`vX.Y.Z`). They are in-scope for that cut’s ship bar even when the theme is unrelated (map, networking, …).

### Patch cuts

After shipping `vX.Y.Z`, the default next patch (`vX.Y.Z+1`) ship bar is: escaped defects **plus** a fresh hygiene inventory (code scanning + Dependabot). Theme work is optional on a patch; hygiene is not.

## New tickets

```bash
# after gh issue create … — pillar milestone, then scores:
./bin/issue-score.sh <n> --impact=N --effort=N
# release label ONLY if theme + Impact gate match (docs/versioning.md):
# gh issue edit <n> --add-label v0.0.3
```

Do **not** default to `$(cat docs/CURRENT_RELEASE)`.

Defects: `defect` + `escaped` (after a release tag) or `caught` (before release). An escaped defect gets `needs attention` until triaged. Only a high-priority, breaking one (Impact ≥ 4) from `vX.Y.Z` also gets the patch label `vX.Y.Z+1` (create it if missing; never `vX.Y.Z-patch`, which semver sorts before `vX.Y.Z`), plus a `## Caused by` section. See `docs/versioning.md#defects`.

Debt: absorb small gaps in-parent (`docs/gap-check.md`); else evaluate-and-place with scores + pillar; label only if gate matches.

## Cuts (active)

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
| `v1.0.1` | Hosting-company patch | Escaped defects + [cut hygiene](#cut-hygiene-every-cut) (Code scanning + Dependabot) |

`v1.0.0` is open (`CURRENT_RELEASE`). After it ships, open `v1.0.1` with a fresh hygiene inventory (do not skip).

## Branch & PR cleanup

Stale `feature/*` / `batch/*` branches pile up fast. After every merge (or abandoned PR), clean up in the same turn:

```bash
# Prefer delete-branch on merge:
gh pr merge <pr> --merge --delete-branch
# If already merged without delete:
gh pr view <pr> --json headRefName -q .headRefName   # note BRANCH
git push origin --delete "$BRANCH"                    # remote
git branch -d "$BRANCH" 2>/dev/null || git branch -D "$BRANCH"
git worktree list
git worktree remove <path> 2>/dev/null || true        # if a wt used that branch
git fetch --prune
```

- Merged PR → delete remote head + local branch + worktree.
- Closed / abandoned PR (not merging) → same deletes once the user confirms abandon (or the ticket is dropped).
- After a `batch/…` lands on the default branch → delete the batch branch and each ticket branch that was only for that batch.
- Do not leave “merged but branch still on origin” — that is how we get ~100 dead branches.
- Periodic hygiene when asked: `git fetch --prune` then list `git branch -r` / `gh api repos/…/branches` for `feature/*` and `batch/*` with no open PR and already merged → delete.
