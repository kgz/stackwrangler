# Where local smokes live

New smokes go under `smokes/<area>/`. `bin/` stays product and tooling (`awsbox`, `e2e.sh`, `ci-smokes.sh`, board scripts).

Run a smoke by path:

```bash
./smokes/<area>/<name>.sh
```

`./bin/e2e.sh` invokes the broad local set via `./smokes/<area>/…` directly. CI runs the curated subset via `./bin/ci-smokes.sh` (`.github/workflows/smokes-ci.yml`, #807).

**CI pass cache.** `smokes-ci`, `parity-free` and `core-mode` hash the tracked files that can change their result (`./bin/ci-pass-cache.sh key`, which leaves out `docs/`, `docs-site/`, `design/`, `openspec/`, `*.md` and unrelated workflows; `core-mode` instead uses `--only` for its image / console / patch / Core Mode smoke inputs, which includes the `design/` paths baked into the console image). If that hash already passed, the job reports green without bringing LocalEmu up: either the Actions cache has a pass marker, or on `main` the merged PR's head passed with the same hash and that check run completed in the current UTC ISO week. Any code, smoke, patch or lockfile change reruns in full. To force a rerun everywhere, bump `CI_PASS_SALT` in `bin/ci-pass-cache.sh` (default `1`; the key also hashes the UTC ISO week, `date -u +%G-W%V`, so every pass marker expires weekly and floating base images / apt packages get a full rerun) or delete the `ci-pass-*` caches under **Actions → Caches** (`gh cache list --key ci-pass` then `gh cache delete <key>`).

Inside a smoke, the repo root is two levels up:

```bash
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
```

To resolve a basename to its path (used by parity drivers):

```bash
source "$ROOT/smokes/lib/smoke-path.sh"
smoke_path lambda-smoke   # → $ROOT/smokes/lambda/lambda-smoke.sh
```

## Areas

Same spirit as the catalogue milestones. Match the script prefix, then the exceptions below.

| Dir | Put here |
|-----|----------|
| `smokes/lambda/` | `lambda-*` (incl. `lambda-ecr-smoke.sh`), `sqs-lambda-dlq-smoke.sh`, `sqs-lambda-batch-failures-smoke.sh`, `sqs-lambda-esm-enable-smoke.sh`, `sqs-lambda-esm-cred-refresh-smoke.sh`, `stream-lambda-esm-cred-refresh-smoke.sh`, `sqs-lambda-queueurl-smoke.sh`, `sqs-lambda-fifo-esm-mc-smoke.sh` |
| `smokes/messaging/` | `sqs-*`, `sns-*`, `events-*`, `scheduler-*`, `sfn-*`, `kinesis-*` |
| `smokes/networking/` | `vpc-*`, `sg-*`, `elbv2-*`, `route53-*`, `r53-*`, `vpce-*`, `egress-*`, `waf-*`, `network-firewall-*` |
| `smokes/compute/` | `ecs-*` (incl. `ecs-sqs-queueurl-smoke.sh`), `ec2-*`, `ecr-*`, `batch-*`, `autoscaling-*`, `application-autoscaling-*`, `apprunner-*`, `elasticbeanstalk-*`, `codedeploy-*` |
| `smokes/apigw/` | `apigw-*` |
| `smokes/data/` | `dynamodb-*`, `rds-*` |
| `smokes/transfer/` | `transfer-*`, `org-path-smoke.sh` (#781) |
| `smokes/security/` | `kms-*`, `secrets-*`, `resource-policy-*`, `oidc-*`, `multi-account-*`, `acm-*`, `prowler-*`, `iam-access-denied.sh`, `iam-simulate-policy-smoke.sh`, `iam-permissions-boundary-key-smoke.sh`, `iam-role-path-arn-smoke.sh`, `iam-policy-arn-condition-smoke.sh`, `lambda-esm-mapping-arn-smoke.sh`, `lambda-esm-function-arn-smoke.sh`, `iam-alarm-sns-sub-arn-smoke.sh`, `scheduler-iam-arns-smoke.sh`, `ec2-vpc-condition-keys-smoke.sh`, `api-call-log-*.sh` |
| `smokes/s3/` | `s3-*` (including `s3-parity.sh`) |
| `smokes/iac/` | `cfn-*`, `cdk-*`, `sam-*`, `serverless-*-smoke.sh`, `terraform-*`, `dev-apply-hook-smoke.sh`, `iac-smoke.sh` |
| `smokes/account/` | `mirror-*`, `custom-id-*`, `labels-*` |
| `smokes/parity/` | `aws-parity-*` (legacy); dual-target `checks/*` + `catalog.yaml` via [`bin/parity`](../bin/parity) — [parity-suites.md](parity-suites.md) |
| `smokes/logs/` | `logs-*` (CloudWatch Logs catalogue) |

`sqs-lambda-dlq-smoke.sh` / `sqs-lambda-esm-enable-smoke.sh` / `sqs-lambda-esm-cred-refresh-smoke.sh` / `stream-lambda-esm-cred-refresh-smoke.sh` / `sqs-lambda-queueurl-smoke.sh` are lambda, not messaging (`dlq`/`batch-failures`/`cred-refresh` need `python3` with `boto3`). WAF is networking (same milestone as VPC / ELB / DNS).

## Stay in `bin/`

Checks that are not smokes stay next to the tooling they support: `serverless-v3-fixture-check.sh`, `vpc-egress-bridge-check.sh`, `oidc-mint.py`.
