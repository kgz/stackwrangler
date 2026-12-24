# Versioning (product release vs pillars)

Two axes. Do not collapse them.

| Axis | Mechanism | Meaning |
|------|-----------|---------|
| **Pillar** | GitHub **milestone** (`Platform`, `Identity & authz`, …) | Category / workstream. See [version-plan.md](version-plan.md#pillars). |
| **Product release** | Issue **label** matching semver (`v0.0.2`) + git **tag** / GitHub Release | Which product cut the ticket belongs to. |

Current open cut: see [CURRENT_RELEASE](CURRENT_RELEASE).

**Roadmap:** [version-plan.md](version-plan.md).

| Cut | Theme |
|-----|--------|
| **v0.0.1** | Baseline account (historical). |
| **v0.0.2** | **Public** — install, docs-site, public hygiene (`public-ready`). |
| **v0.0.3** | **Trust** — core-stack bugs + security/authz (false confidence). Impact ≥ 4. |
| **v0.0.4** | **Accuracy** — core Debt/docs/smoke/console depth on shipped services. Impact ≥ 3. |
| **v0.0.5** | **Security / deps** — Dependabot + IAM/condition-key fidelity (shipped). |
| **v0.0.6** | **Maturity / testing** — parity suites, smoke-matrix sad/authz, free-ci (shipped). |
| **v0.0.7** | **Dev persistence / local fidelity** — restore/dev-mode + ECS/RDS/IAM local fidelity (shipped). |
| **v0.0.8** | **Escaped local fidelity** — v0.0.7 patch: restore/ELB/ECS/TLS hard blocks. Impact ≥ 4. |
| **v0.1.0** | **Org path** — Transfer→…→RDS learning/staging path. Path-critical. Ship bar: stranger runs example + SFTP ingest; same resources in CLI/console/IaC (see [version-plan.md](version-plan.md)). *(shipped)* |
| **v0.1.1** | **Prove + path UI** — free-ci / smoke sad-authz + org-path console honesty (see [version-plan.md](version-plan.md)). *(shipped)* |
| **v0.1.2** | **Escaped prove/path fidelity** — v0.1.1 patch: Impact ≥ 4 proof/path/runtime hard blocks (see [version-plan.md](version-plan.md)). *(shipped)* |
| **v0.1.3** | **Escaped core fidelity** — v0.1.2 patch: Impact ≥ 4 path/runtime/proof-critical (see [version-plan.md](version-plan.md)). *(shipped)* |
| **v0.1.4** | **Core Mode** — single-container first-run (see [version-plan.md](version-plan.md)). *(shipped)* |
| **v0.1.5** | **Console create/detail** — shipped-surface console Debt. *(shipped)* |
| **v0.1.6** | **Lambda / ESM / APIGW fidelity**. *(shipped)* |
| **v0.1.7** | **Networking polish** — ELB / SG / R53 / ACM. *(shipped)* |
| **v0.1.8** | **WAF / Firewall edge**. *(shipped)* |
| **v0.1.9** | **Architecture map / topology** — honesty map, Trace Path, mega-org UX (see [version-plan.md](version-plan.md)). *(shipped)* |
| **v1.0.0** | **Hosting-company ready** — Dependabot lane, CI console/docs build guard, high-focus Debt (see [version-plan.md](version-plan.md)). |

Out-of-footprint / catalogue-width work stays **unlabelled** — milestone only.

## Scoring (Impact + Effort)

Every new ticket gets Project #8 number fields **Impact** (1–5) and **Effort** (1–5). See [version-plan.md](version-plan.md#scoring).

```bash
./bin/issue-score.sh <issue> --impact=N --effort=N
```

Work order inside a cut: Impact desc, then Effort asc.  
`priority_key = Impact * 10 - Effort` is for ordering only — **not** for auto-evicting tickets from a cut.

## Freeze (required for every new ticket)

No new open issue without:

1. A **pillar** milestone (see [version-plan.md](version-plan.md#pillars))
2. **Impact** + **Effort** via `./bin/issue-score.sh`
3. A **release label only** if theme + Impact gate match (below); otherwise **no version label**

Agents must not create unlabelled-for-pillar or unscored tickets. Unlabelled-for-version is correct for backlog width.

## New tickets

1. Assign the right **pillar** milestone.
2. Set **Impact** + **Effort** (`./bin/issue-score.sh`).
3. Add a **release label only** if the ticket matches an open cut’s theme + Impact gate (below). Otherwise **no version label**.
4. Board + tracker as usual (`./bin/board-status.sh`, `bin/board-tracker.tsv`).

### When to add a release label

| Cut | Add label if… |
|-----|----------------|
| `v0.0.2` | Blocks public OSS (`public-ready` or equivalent). |
| `v0.0.3` | Core-stack bug/authz with Impact ≥ 4 (Impact 5 always). |
| `v0.0.4` | Core Debt/docs/accuracy with Impact ≥ 3. |
| `v0.0.5` | Dependabot / lockfile or IAM fidelity on shipped surfaces (cut closed). |
| `v0.0.6` | (shipped) Core-stack smoke/parity/proof gap Impact ≥ 3; CI/docs Impact ≥ 2. |
| `v0.0.7` | (shipped) Dev persistence / local fidelity; Impact ≥ 4. |
| `v0.0.8` | (shipped) Escaped local fidelity (restore/ELB/ECS/TLS); Impact ≥ 4. |
| `v0.1.0` | (shipped) Org-path critical only. |
| `v0.1.1` | (shipped) Prove + path UI. |
| `v0.1.2` | (shipped) Escaped prove/path fidelity; Impact ≥ 4. |
| `v0.1.3` | (shipped) Escaped core fidelity; Impact ≥ 4. |
| `v0.1.4` | (shipped) Core Mode path-critical + related persist/prove. |
| `v0.1.5` | (shipped) Console create/detail on shipped surfaces; Impact ≥ 2. |
| `v0.1.6` | (shipped) Lambda / ESM / APIGW fidelity. |
| `v0.1.7` | (shipped) Networking polish (ELB / SG / R53 / ACM). |
| `v0.1.8` | (shipped) WAF / Firewall edge Debt. |
| `v0.1.9` | (shipped) Architecture map / Topology & reachability productization; Impact ≥ 3 (Impact ≥ 4 Trace Path / hairpin). |
| `v1.0.0` | Dependabot / lockfile on shipped surfaces, CI build guards, `high-focus` Debt. Not catalogue width. |

**Do not** default new / Debt tickets to `$(cat docs/CURRENT_RELEASE)`. Exception: an escaped defect gets the patch label of the release it escaped from ([Defects](#defects)).

### Cut hygiene (every cut — code scanning + Dependabot)

When **opening or re-evaluating** a cut (theme or patch), always inventory open **Code scanning** alerts and **Dependabot** alerts/PRs and pull them into that cut:

- Prefer **one** (or two) hygiene tickets per cut — `Hygiene: code scanning for vX.Y.Z` / `Hygiene: Dependabot for vX.Y.Z` — not one issue per alert.
- Dismiss emulator false positives per [code-scanning.md](code-scanning.md); fix real findings in-cut (fast-track).
- Breaking majors that need a product decision get their **own** ticket (or a documented Dependabot ignore) — still labelled for the cut.
- Patch cuts (`vX.Y.Z+1`) default to escaped defects **plus** a fresh hygiene inventory.

Agent procedure: skill `release-version` (maintainer, global) with the cut hygiene steps in [.cursor/workflow.md](../.cursor/workflow.md).

**Evaluate and place** — score, pick the matching cut (or none), stop. Do **not** bump other tickets out of a cut when filing Debt. Hygiene tickets are the floor of a cut’s ship bar — do not demote them off to keep WIP soft.

**In progress / in review:** keep the card’s release label if it has one; do not force `CURRENT_RELEASE` onto unlabelled backlog work. If it already has a planning cut label and you start it, leave that label (or move to `CURRENT_RELEASE` only when the card is intentionally pulled into the active cut).

## Debt / gap follow-ups

See [gap-check.md](gap-check.md). Prefer absorbing small additive gaps into the parent PR. If filing Debt: score + pillar always; release label only if the gate matches.

## Defects

A defect is behaviour that is wrong in shipped or merged code. That's different from Debt, which is a known gap you chose to leave. Label every defect ticket so we can graph how many there are, where they were found and what caused them.

| Label | When |
|-------|------|
| `defect` | Always, on any defect ticket. |
| `escaped` | Found after it shipped in a release tag (users, a later ticket, a local stack on that tag). |
| `caught` | Found before release: PR review, gap check, batch-branch testing, CI. Add it once the label exists; until then, leave it off. |
| `needs attention` | New `escaped` defects, until someone has triaged them (scored, placed, cause traced). Remove it at triage. |
| `vX.Y.Z+1` | Only for a **high-priority, breaking** escaped defect (Impact ≥ 4: a documented workflow fails, or state is lost, on release `vX.Y.Z`). It gets that release's next patch label, e.g. `v0.0.8` for `v0.0.7` (create the label if it's missing, description "Patch for vX.Y.Z"). This is the one exception to "never auto-label". The fix ships as a patch release, not inside the open cut. Other escaped defects are placed like any ticket (cut gate or unlabelled). Don't use `vX.Y.Z-patch`: semver sorts a pre-release *before* `vX.Y.Z`. |

A bug found inside the PR that introduced it is fixed in that PR. No ticket is needed. File `caught` only when the fix can't go in the same PR.

Every defect body ends with:

```markdown
## Caused by
- <commit or PR link> (#<issue>): what it changed that introduced the defect
- **Why it escaped:** which check should have caught it and didn't (smoke, review, gap check, CI)
```

Find the commit with `git log -S '<code>' -- <file>` or `git blame`. If you can't trace it yet, write "Not traced yet" and keep `needs attention`. Pillar milestone + `./bin/issue-score.sh` still apply ([Freeze](#freeze-required-for-every-new-ticket)).

Reporting: `gh issue list --label defect --state all --json number,labels,body` (split by `escaped` / `caught`; group by the `Caused by` links).

## Soft WIP

If an open cut grows past ~15 labelled issues, run a deliberate demote pass (lowest Impact, then highest Effort → next cut or unlabelled). Never as a side effect of `gh issue create`.

## Board views

Project #8 should keep a view per active cut plus triage views. Filters/sorts: [version-plan.md](version-plan.md#board-views).

## Cut a release

Before / with the tag, add a **docs-site changelog** entry in [`docs-site/guide/changelog.md`](../docs-site/guide/changelog.md) (nav: Changelog). Include install one-liner (`ghcr.io/kgz/stackwrangler:vX.Y.Z` `docker run … up` — APIs + CLI profile + console web app) and issue-linked highlights. Align the GitHub Release body with that page. Agent loop: skill `release-version`.

```bash
./bin/release-tag.sh v0.0.7 --next v0.1.0
./bin/check-current-release.sh
```

That script:

1. Tags `origin/main` (or `RELEASE_SHA`) as the version
2. Creates a GitHub Release
3. Ensures labels exist for the shipped cut **and** `--next`
4. Writes `docs/CURRENT_RELEASE` to **`--next`** (never the tag just shipped)

Then mark the shipped cut in [version-plan.md](version-plan.md), strip leftover `label:<shipped>` from open issues, and confirm with `./bin/check-current-release.sh` (fails if `CURRENT_RELEASE` still points at a shipped Release, or open issues still carry a shipped cut label).

Do not cut a public GitHub Release while open Impact ≥ 5 core trust bugs are unwaived.
