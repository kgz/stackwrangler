# Dual-target parity suites

Permanent, re-runnable checks that exercise the **same assertions** against LocalEmu (`local`) and real AWS (`real`). Catalog + runner live in-repo; real runs always need an explicit cost approval flag.

```bash
./bin/parity list
./bin/parity list --suite free-ci
./bin/parity list --tier free

# Local only (automation-friendly; no --approve-cost)
./bin/parity run --tier free --target local

# CI (`parity-free` / job `free-ci local parity`): free-ci suite on LocalEmu
# ./bin/parity run --suite free-ci --target local

# Real AWS (prints cost/residual banner; refuses without flag)
./bin/parity run --suite v005 --target real --approve-cost

# One check, both targets
./bin/parity run --id scheduler-delivery --target both --approve-cost
```

## Layout

| Path | Role |
|------|------|
| [`smokes/parity/catalog.yaml`](../smokes/parity/catalog.yaml) | Registry: id, covers, cost tier, residual, suites, script |
| [`smokes/parity/lib/parity-common.sh`](../smokes/parity/lib/parity-common.sh) | Target setup, cleanup LIFO, fixture KMS helper |
| [`smokes/parity/checks/*.sh`](../smokes/parity/checks/) | Dual-mode check bodies (`PARITY_TARGET=local\|real`) |
| [`bin/parity`](../bin/parity) | `list` / `run` |
| Legacy `smokes/parity/aws-parity-*.sh` | Older monoliths; catalogued as `legacy-*` |

Local smokes under `smokes/{messaging,security}/` for these tickets are thin wrappers that `exec` the dual-mode check with `PARITY_TARGET=local` so `e2e.sh` keeps working.

## Cost tiers

| Tier | Meaning | Typical automation |
|------|---------|--------------------|
| **free** | Teardown → ~$0; no sticky residual when fixtures reused | CI / regular local; real with `--approve-cost` when you want |
| **low** | Short-lived cents-level metering; no multi-day residual | Manual or scheduled with approval |
| **high** | Sticky residual (new CMK 7-day pending delete, recovery windows) or teardown-fail risk | Manual only |

`--target real|both` always requires `--approve-cost`, even for `free` tier (agents and humans must opt in).

**Paid / approval** (`suites: [paid-approval]`, `requires_approval: true`): billable checks that are never in `free-ci` and need explicit cost approval in the current turn before any real run — NLB dataplane, Route 53 private zone, ECS on EC2 ([aws-parity-networking.md](aws-parity-networking.md), [#980](https://github.com/kgz/stackwrangler/issues/980)). They set `PARITY_LEFTOVER_CHECK` so a run fails when anything survives teardown. List: `./bin/parity list --suite paid-approval`.

## KMS fixtures (do not stack CMKs)

Prefer existing fixture aliases (see [AGENTS.md](../AGENTS.md) / aws-cost-approval):

- Trust / ViaService: `alias/sw-parity-fixture-trust-via` (`AWSBOX_PARITY_KMS_KEY_ID`)
- batch10 encrypt/decrypt: `alias/sw-parity-fixture-batch10` (`AWSBOX_PARITY_KMS_BATCH_KEY_ID`)

`parity_resolve_kms_fixture` reuses the fixture when present. It creates + `schedule-key-deletion` (7-day minimum) only if the fixture is missing — that path is the residual called out in the catalog.

## Adding a check

1. Write `smokes/parity/checks/<id>.sh` sourcing `parity-common.sh`, calling `parity_setup`, registering `on_cleanup`, ending with `parity_finish`.
2. Add a row to `catalog.yaml` (`cost_tier`, `est_cost`, `residual`, `suites`, `targets`).
3. Optionally thin-wrap a local smoke: `PARITY_TARGET=local; exec …/checks/<id>.sh`.
4. Document any sticky residual honestly — prefer designs that reuse fixtures.
5. Billable checks: tag with `parity_run_id` (`sw-parity-run=<id>`) and set `PARITY_LEFTOVER_CHECK=<fn>` so a teardown miss fails the run (pattern: `smokes/parity/aws-parity-nlb-dataplane.sh`).
6. If the check recreates the `localstack` container (persistence / restart smokes), set `recreates_stack: true`. `bin/parity` runs those last, and the smoke's cleanup must leave the stack ready via `localemu_wait_ready` in [`smokes/lib/localemu-ready.sh`](../smokes/lib/localemu-ready.sh) (`localemu_wait_ready <endpoint> [timeout=180] [passes=3] [extra calls]`: health + init READY + signed STS/IAM/EC2 with local keys only, each probe capped to the remaining budget; the optional 4th argument adds `;`-separated aws CLI calls, e.g. `"lambda list-functions --max-items 1"`, and `LOCALEMU_READY_BASE_CALLS` replaces the default STS/IAM/EC2 set for emulators started with a narrow `SERVICES` list (the mirror smokes); a local-emu-env refusal such as a real-looking key or non-loopback endpoint fails at once), failing the check rather than swallowing a timeout. Before each `--target local` check, `bin/parity` does one health probe and waits up to 120s (logged) if the endpoint isn't answering.

## Suites (tags)

Examples in the catalog: `free-ci`, `v005`, `scheduler`, `iam`, `kms`, `legacy`, `trust`. Filter with `--suite`.

## Prove coverage

Honest inventory % (not “% of AWS”):

```bash
./bin/coverage-report.sh          # overall = mean(matrix, test-paths, free-ci)
./bin/coverage-report.sh --gaps   # open no/debt/missing + free-ci missing/uncatalogued
```

Raising free-ci %: catalogue free `aws-parity-*.sh` leftovers into `catalog.yaml` with `suites: […, free-ci]`, prefer dual-mode `checks/*` under `$1`; `cost_tier: free` checks not yet in `free-ci` also count against the % and appear under `--gaps` (`free_ci.missing_from_suite` in `--json`) ([#998](https://github.com/kgz/stackwrangler/issues/998)). See [#676](https://github.com/kgz/stackwrangler/issues/676). The catalog is read with PyYAML (same as `bin/parity`); a missing catalog, zero parsed checks or a zero denominator fails the report instead of showing 0% ([#994](https://github.com/kgz/stackwrangler/issues/994)).

Free-ci % = unique `cost_tier: free` ids in `free-ci` ÷ (unique `cost_tier: free` ids + uncatalogued free `aws-parity-*.sh`). Metered checks in `free-ci` don't count.

`free-ci` (local CI / free re-runs): dual-mode v0.0.5 checks, v0.1.4–v0.1.8 free checks (`persist-save-fail-local`, `console-surface-apis-local`, `lambda-init-duration`, `esm-failed-fn-get-local`, `wafv2-bytematch-apigw`, `nfw-evaluate-packet-local`), and free legacy (`iam-denied`, `batch10`, `cfn-s3-lambda`, `cfn-authz`, `cfn-path-scoped-role` [#679], `sg-prefixlist-description` [#682], `trust-v003`). `legacy-hf-cheap` stays `low` (real schedule wait) until split. List: `./bin/parity list --suite free-ci`.

Catalogued `cost_tier: free` checks currently left out of `free-ci` (kept in the `free-ci` denominator because all three are CI-eligible once split, configured or fixed):

- `core-mode-local` ([#1003](https://github.com/kgz/stackwrangler/issues/1003)): runs `./bin/build-release-images.sh --tag local` (five Docker builds including full console `yarn install` + `yarn build` and patched `localemu` images) and starts a second concurrent LocalEmu container (`sw-core-mode-smoke`) alongside `parity-free`'s running Full Mode stack — ~76s warm locally / ~4–6m cold on GitHub Actions, pushing `parity-free` past ~15m and risking OOM on 7 GiB `ubuntu-latest` runners (needs a standalone job without Full Mode `stackwrangler up`).
- `fms-sg-common-local` ([#1004](https://github.com/kgz/stackwrangler/issues/1004)): requires multi-account `AWSBOX_ACCOUNT_IDS` (`awsbox-a=111111111111,awsbox-b=222222222222,…`) on LocalEmu; `parity-free` runs default single-account `./bin/stackwrangler up --force` (`000000000000`).
- `elbv2-rule-transforms-local` ([#1013](https://github.com/kgz/stackwrangler/issues/1013)): passes locally, but on GitHub `ubuntu-latest` the first `ec2 run-instances` into a VPC (pubport bridge + instance start) drops host connections to `127.0.0.1:4566` for a few seconds while LocalEmu stays healthy, so the aws CLI fails with `Could not connect`. It goes back into `free-ci` once VPC EC2 is stable on the runner.

## Env

| Var | Meaning |
|-----|---------|
| `PARITY_TARGET` | `local` / `real` (set by runner) |
| `PARITY_COST_APPROVED` | `1` only with `bin/parity … --approve-cost`; `parity_setup` refuses `PARITY_TARGET=real` without it |
| `AWSBOX_PARITY_REGION` / `STACKWRANGLER_PARITY_REGION` | Real region (default `ap-southeast-2`) |
| `AWSBOX_PARITY_KEEP=1` / `--keep` | Skip teardown |
| `AWSBOX_PARITY_KMS_KEY_ID` | Override ViaService fixture alias |
| `AWSBOX_PARITY_SKIP_LOCAL` / `SKIP_REAL` | Legacy script toggles |
