# Parity suites for cuts v0.1.4–v0.1.8

Re-runnable free/low checks for the five-cut sweep. Runner: [`bin/parity`](../bin/parity). Catalog: [`smokes/parity/catalog.yaml`](../smokes/parity/catalog.yaml).

```bash
./bin/parity list --suite v014   # … v015 v016 v017 v018
./bin/parity run --suite v014 --target local
# Real free/low (explicit):
./bin/parity run --suite v016 --tier free --target real --approve-cost
```

Every check header cites **Source (AWS)** and/or **Source (local product)**. Local-only rows are intentional (no public AWS API, or org/ALB cost beyond free).

| Suite | Theme | Checks (ids) | Tier / target |
|-------|-------|--------------|---------------|
| `v014` | Core Mode | `core-mode-local`, `persist-save-fail-local` | free / local |
| `v015` | Console create/detail | `console-surface-apis-local` | free / local |
| `v016` | Lambda / ESM | `lambda-init-duration`, `esm-failed-fn-get-local` | free / both+local |
| `v017` | Networking | `ec2-vpc-condition-keys` (#813 multi-ARN), `elbv2-sg-member`, `elbv2-rule-transforms-local` | free+low / both+local |
| `v018` | WAF / Firewall | `wafv2-bytematch-apigw`, `nfw-evaluate-packet-local`, `fms-sg-common-local` | free / both+local |

## Cost / residual (real)

| id | est | residual |
|----|-----|----------|
| `lambda-init-duration` | ~$0 (2 invokes + short-lived role/fn) | none if torn down |
| `ec2-vpc-condition-keys` | ~$0 (empty VPCs + SGs) | none |
| `elbv2-sg-member` | ~$0.02 / ~15m (ALB + Fargate) | none if torn down |
| `wafv2-bytematch-apigw` | ~$0 (WebACL + REST API deleted) | none if torn down |
| local-only ids | $0 | n/a |

KMS fixtures: reuse `alias/sw-parity-fixture-*` only — do not stack CMKs.

## Green room

After suite scripts exist on the cut’s `batch/v0.1.x` tip, a green-room reviewer walks AC + `bin/parity list/run --suite v0xx --target local` (+ free real when approved) before ship.

## Real-run notes (2026-12-01)

- `lambda-init-duration` (real): needs IAM role propagation retries (shipped).
- `ec2-vpc-condition-keys` (real): **gap** — `CreateSecurityGroup` with Allow conditioned on `ec2:CreateAction=CreateVpc` **succeeded** on AWS (local denies). Likely CreateAction absent/different on CreateSecurityGroup request context; follow up before trusting that sad path as AWS-identical.
- `wafv2-bytematch-apigw` (real): AssociateWebACL needs retries while REST stage propagates.
