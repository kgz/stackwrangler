# Test path rubric (lookup)

**Quick answer:** search this page for the path (e.g. `s3:PutObject`, `AccessDenied`, `SFTP put`).  
If it’s not listed, it is **untested** — add a smoke + row, or a Debt ticket.

Companion tables: [smoke-matrix.md](smoke-matrix.md) (yes/no grid) · [gap-check.md](gap-check.md) (before `done`).  
Smokes live in `smokes/<area>/` ([smokes.md](smokes.md)). Paths below are `./smokes/<area>/…`.

## Legend

| Kind | Meaning |
|------|---------|
| **happy** | Expected success |
| **sad/authz** | Deliberate deny / missing permission |
| **sad/other** | Missing resource, bad state, tool missing |
| **ui** | Playwright / console interaction |

| Status | Meaning |
|--------|---------|
| covered | Script asserts the outcome |
| thin | Partial / incidental only |
| missing | No automated check |
| debt | Tracked gap (link the issue) |
| pending | Script written, not yet run on the named target (e.g. real AWS awaiting cost approval); not scored |
| n/a | Out of scope — listed for search, not scored |

Score with the matrix via `./bin/coverage-report.sh` (`thin` = half credit).

---

## Path → coverage

| Path / scenario | Kind | Status | How |
|-----------------|------|--------|-----|
| Prove coverage report: matrix cell classifier (prose ≠ gap) + freeish/uncatalogued + PyYAML `free-ci` `missing_from_suite` | happy + sad | covered | `./smokes/platform/coverage-report-smoke.sh` (`./bin/coverage-report.sh --self-test`) · [#676](https://github.com/kgz/stackwrangler/issues/676) · [#994](https://github.com/kgz/stackwrangler/issues/994) · [#998](https://github.com/kgz/stackwrangler/issues/998) |
| Prove coverage report: test-paths / smoke-matrix tables keep counting across blank lines (stop at next heading) | happy | covered | `./smokes/platform/coverage-report-smoke.sh` (`./bin/coverage-report.sh --self-test`) · [#1011](https://github.com/kgz/stackwrangler/issues/1011) |
| Shell lint: no `\| grep -q` pipelines in tracked scripts under `pipefail`, `smokes/lib/`, or workflows (SIGPIPE 141 can flip `if … \| grep -q`); `# grep-q-ok` opts out; self-test flags `egrep`/`fgrep`, `\|&`, subshell `\| ( grep -q … )`, `LC_ALL=C` / `sudo` / `time` wrappers, `-q` anywhere in grep args (`-A 1 -q`, `-e x -q`, `--regexp x -q`, `-m1 -q`), multi-line `\|` / `\` / blank-line pipelines, and passes drained / here-string / quoted strings (single, double, multi-line) / heredoc bodies (`<<EOF`, `<<'EOF'`, `<<-EOF`) / `--regexp -q` / `\|\| grep` / comment forms (offline) | happy + sad | covered | `./smokes/platform/grep-q-pipefail-lint.sh` · CI: `.github/workflows/smokes-ci.yml` · [#1022](https://github.com/kgz/stackwrangler/issues/1022) |
| Mode CLI: `up --test\|--dev`, `status` mode line, wipe-path markers, compose test/dev (no LocalEmu) | happy | covered | `./smokes/platform/mode-cli-smoke.sh` · [dev-mode.md](dev-mode.md) · [#288](https://github.com/kgz/stackwrangler/issues/288) |
| `up` keeps compose overrides (`COMPOSE_EXTRA` / `override.yml` / `.awsbox/compose.local.yml`; dev `restart: unless-stopped`) | happy | covered | `./smokes/platform/up-compose-extra-smoke.sh` · [dev-mode.md](dev-mode.md) · [#748](https://github.com/kgz/stackwrangler/issues/748) |
| Dev mode: core compose + RDS containers get `restart: unless-stopped`; ephemeral `--test` stays `no` | happy + sad/other | covered | `./smokes/platform/dev-restart-policy-smoke.sh` · [dev-mode.md](dev-mode.md) · [#763](https://github.com/kgz/stackwrangler/issues/763) |
| `up` with custom keys in `.env`: S3 write probe uses them; a mismatch reports the key, not disk full (offline, stub `aws`) | happy + sad | covered | `./smokes/platform/up-env-keys-smoke.sh` · [#749](https://github.com/kgz/stackwrangler/issues/749) |
| ECR edge network: default `10.254.218.0/24`, IP derived from subnet, overlap with another Docker network fails `up` early (offline, stub `docker`) | happy + sad | covered | `./smokes/platform/ecr-edge-subnet-smoke.sh` · [#750](https://github.com/kgz/stackwrangler/issues/750) |
| `up --dev` as a user other than uid 1000: boot hook hands `.awsbox/dev/localemu` to `localemu` | happy | covered | `./smokes/platform/dev-state-owner-smoke.sh` · [#754](https://github.com/kgz/stackwrangler/issues/754) |
| `--dev` down keeps `<project>_default` so bridge-mode ECS tasks resume after `up --dev` | happy | covered | `./smokes/platform/dev-down-keeps-network-smoke.sh` · [#753](https://github.com/kgz/stackwrangler/issues/753) |
| Batch gate `up`: shared `flock` serialises concurrent worktree ups; gate refusal times out exit 3 naming the holder; rc propagates; lock released on SIGTERM; missing `flock` fails clearly (offline, stub `docker`) | happy + sad | covered | `./smokes/platform/batch-resource-gate-up-smoke.sh` · [#1018](https://github.com/kgz/stackwrangler/issues/1018) |
| ECS restore: every container of a multi-container task resumes; restored tasks list as RUNNING; RunTask on a held host port reports `RESOURCE:PORTS` | happy + sad | covered | `./smokes/platform/ecs-restore-multi-container-smoke.sh` · [#747](https://github.com/kgz/stackwrangler/issues/747) |
| ECS service `desiredCount=1` restores `runningCount=1` after `down` → `up --dev` (replaces STOPPED tasks) | happy | covered | `./smokes/platform/ecs-service-restore-replace-smoke.sh` · [#826](https://github.com/kgz/stackwrangler/issues/826) |
| Dev keep-data: `up --dev` → `down` → `up --dev` keeps Seaweed + IAM; `reset` empties | happy | covered | `./smokes/platform/mode-dev-keep-data-smoke.sh` · [dev-mode.md](dev-mode.md) · [#288](https://github.com/kgz/stackwrangler/issues/288) |
| Persist recreate: S3+IAM+Secrets+SSM+DDB+Lambda survive LocalEmu recreate | happy | covered | `./smokes/platform/persist-recreate-smoke.sh` · [dev-mode.md](dev-mode.md) · [#200](https://github.com/kgz/stackwrangler/issues/200) |
| Reset wipes `localemu-rds-*` containers + `localemu-rds-*-data` volumes | happy | covered | `./smokes/platform/mode-reset-rds-wipe-smoke.sh` · [dev-mode.md](dev-mode.md) · [#200](https://github.com/kgz/stackwrangler/issues/200) |
| Aurora MySQL ReaderEndpoint second port round-robins ≥2 readers (read-only, not writer); port stable across failover; delete removes forwarder | happy | covered | `./smokes/data/rds-aurora-mysql-reader-endpoint-smoke.sh` · [#845](https://github.com/kgz/stackwrangler/issues/845) |
| **RDS Describe Address VERIFY_IDENTITY rejects hostname not on leaf** | sad | covered | `./smokes/data/rds-endpoint-resolvable-smoke.sh` · [#846](https://github.com/kgz/stackwrangler/issues/846) |
| RDS Describe Endpoint.Address (`host.docker.internal`) from container + host network ns | happy | covered | `./smokes/data/rds-endpoint-resolvable-smoke.sh` · [#846](https://github.com/kgz/stackwrangler/issues/846) |
| Warm restart: `--dev` cleanup preserves EC2/ECS/RDS containers; prebuilt ec2-base + awsbox-rt; probe-only iptables | happy | covered | `./smokes/platform/warm-restart-smoke.sh` · [dev-mode.md](dev-mode.md) · [#289](https://github.com/kgz/stackwrangler/issues/289) |
| Warm restart: `down` → `up --dev` keeps same EC2/ECS Docker container IDs | happy | covered | `./smokes/platform/warm-restart-smoke.sh` (live) · [#289](https://github.com/kgz/stackwrangler/issues/289); timed SLA → [#200](https://github.com/kgz/stackwrangler/issues/200) |
| Warm restart: `reset --force` reclaim removes preserved workloads + orphan `localemu-vpc-*` | sad/other | covered | `./smokes/platform/warm-restart-smoke.sh` · [#289](https://github.com/kgz/stackwrangler/issues/289) |
| Public path: cold dir + copied `install/stackwrangler up` (no monorepo compose) | happy | covered | `./smokes/platform/docker-image-install-smoke.sh` · [docker-install.md](docker-install.md) |
| Public path: console HTTP on release nginx image | happy | covered | `./smokes/platform/docker-image-install-smoke.sh` |
| Public path: `aws --profile local` sts + s3 ls after image up | happy | covered | `./smokes/platform/docker-image-install-smoke.sh` |
| Public path: orchestrator `up` without `/var/run/docker.sock` | sad/other | covered | `./smokes/platform/docker-image-install-smoke.sh` |
| Core Mode: `docker run -p 14566:4566 -p 13000:3000` single-container STS + S3 + baked console HTTP + `env` helper + no `~/.aws` write | happy | covered | `./smokes/platform/docker-core-mode-smoke.sh` (`./bin/parity run --id core-mode-local --target local`) · CI: `.github/workflows/core-mode.yml` · [#831](https://github.com/kgz/stackwrangler/issues/831) · [#1003](https://github.com/kgz/stackwrangler/issues/1003) |
| Core Mode: IAM explicit Deny `s3:ListAllMyBuckets` → `AccessDenied` inside single-container image | sad/authz | covered | `./smokes/platform/docker-core-mode-smoke.sh` · [#831](https://github.com/kgz/stackwrangler/issues/831) |
| Public path: after image `ensure_env` + profile write, `~/.stackwrangler` / `~/.aws` files match mount owner (not root) + credentials `0600` | happy | covered | `./smokes/platform/docker-host-owned-smoke.sh` · [docker-install.md](docker-install.md) · [#746](https://github.com/kgz/stackwrangler/issues/746) |
| `aws s3` mb/ls/cp/rm (SeaweedFS profile) | happy | covered | `./smokes/s3/s3-parity.sh` |
| LocalEmu S3 `PERSISTENCE=1` recreate: GetObject + PutObject on restored bucket | happy | covered | `./smokes/s3/s3-persist-recreate-smoke.sh` · [#712](https://github.com/kgz/stackwrangler/issues/712) · [s3-backends.md](s3-backends.md) |
| S3 console buckets/objects | ui | covered | `cd console && yarn test:e2e` / `./bin/e2e.sh` |
| IAM user + deny `s3:ListAllMyBuckets` → AccessDenied | sad/authz | covered | `./smokes/security/iam-access-denied.sh` + IAM console lab |
| IAM SimulateCustomPolicy / SimulatePrincipalPolicy (allow, implicitDeny, explicitDeny, ContextEntries) | happy/authz | covered | `./smokes/security/iam-simulate-policy-smoke.sh` · matches enforcer, not real AWS simulator quirks |
| OIDC `sub=repo:org/app:environment:prod` assumes tight role | happy | covered | `./smokes/security/oidc-smoke.sh` · [oidc.md](oidc.md) |
| OIDC `sub=repo:org/*` assumes any repo in the org | happy | covered | `./smokes/security/oidc-smoke.sh` |
| OIDC feature ref / other org / wrong aud / bad signature denied | sad/authz | covered | `./smokes/security/oidc-smoke.sh` |
| `iam:PassRole` when `iam:PassedToService=events.amazonaws.com` | happy | covered | `./smokes/security/oidc-smoke.sh` |
| `iam:PassRole` to Step Functions denied by `PassedToService` | sad/authz | covered | `./smokes/security/oidc-smoke.sh` |
| `iam:GetRole` only when `aws:ResourceTag/env=prod` | sad/authz | covered | `./smokes/security/oidc-smoke.sh` |
| `iam:CreateRole` with matching `iam:PermissionsBoundary` | happy | covered | `./smokes/security/iam-permissions-boundary-key-smoke.sh` · [oidc.md](oidc.md) |
| `iam:CreateRole` without PermissionsBoundary denied by conditioned Allow | sad/authz | covered | `./smokes/security/iam-permissions-boundary-key-smoke.sh` |
| `lambda:Get/Update/DeleteEventSourceMapping` on `event-source-mapping:*` | happy | covered | `./smokes/security/lambda-esm-mapping-arn-smoke.sh` · [#649](https://github.com/kgz/stackwrangler/issues/649) |
| `lambda:Get/Update/DeleteEventSourceMapping` allowed only on `function:*` → AccessDenied cites mapping ARN | sad/authz | covered | `./smokes/security/lambda-esm-mapping-arn-smoke.sh` |
| `lambda:Update/DeleteEventSourceMapping` with `lambda:FunctionArn` matching mapping function | happy | covered | `./smokes/security/lambda-esm-function-arn-smoke.sh` · [#650](https://github.com/kgz/stackwrangler/issues/650) |
| `lambda:Update/DeleteEventSourceMapping` with `lambda:FunctionArn` for another function denied | sad/authz | covered | `./smokes/security/lambda-esm-function-arn-smoke.sh` |
| `iam:AttachRolePolicy` on role without matching boundary denied | sad/authz | covered | `./smokes/security/iam-permissions-boundary-key-smoke.sh` |
| Role-addressed IAM actions use full ARN including path (`role/team/app/*`) | happy + sad/authz | covered | `./smokes/security/iam-role-path-arn-smoke.sh` |
| `iam:AttachRolePolicy` / `DetachRolePolicy` with matching `iam:PolicyARN` | happy | covered | `./smokes/security/iam-policy-arn-condition-smoke.sh` |
| `iam:AttachRolePolicy` of a different managed policy denied by `iam:PolicyARN` | sad/authz | covered | `./smokes/security/iam-policy-arn-condition-smoke.sh` |
| `cloudwatch:DescribeAlarms` / `DeleteAlarms` on `alarm:<name>` from `AlarmNames` | happy | covered | `./smokes/security/iam-alarm-sns-sub-arn-smoke.sh` · [#651](https://github.com/kgz/stackwrangler/issues/651) |
| `cloudwatch:DescribeAlarms` with multi `AlarmNames` when one name is out of scope → AccessDenied cites that alarm ARN | sad/authz | covered | `./smokes/security/iam-alarm-sns-sub-arn-smoke.sh` |
| `sns:Unsubscribe` / `GetSubscriptionAttributes` / `SetSubscriptionAttributes` on subscription ARN (`<topicArn>:*`) | happy | covered | `./smokes/security/iam-alarm-sns-sub-arn-smoke.sh` · [#651](https://github.com/kgz/stackwrangler/issues/651) |
| Alarm / SNS subscription manage actions allowed only on a different alarm or topic → AccessDenied cites concrete ARN (not `:*`) | sad/authz | covered | `./smokes/security/iam-alarm-sns-sub-arn-smoke.sh` |
| `ec2:CreateSecurityGroup` with TagSpecifications → implicit `ec2:CreateTags` + `ec2:CreateAction` + `aws:RequestTag` | happy | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` · [iam-request-condition-keys.md](iam-request-condition-keys.md) · [#669](https://github.com/kgz/stackwrangler/issues/669) |
| `ec2:CreateSecurityGroup` multi-resource (VPC ARN + `security-group/*`, no Resource `*`) | happy | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` · [#813](https://github.com/kgz/stackwrangler/issues/813) |
| `ec2:CreateSecurityGroup` in other VPC / mismatched RequestTag denied | sad/authz | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| `ec2:CreateSecurityGroup` denied when Resource is only `security-group/*` (omits VPC ARN) | sad/authz | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` · [#813](https://github.com/kgz/stackwrangler/issues/813) |
| Standalone `ec2:CreateTags` with matching RequestTag denied (no `ec2:CreateAction`) | sad/authz | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| Tag-on-create denied when Allow requires wrong `ec2:CreateAction` (e.g. CreateVpc vs CreateSecurityGroup) | sad/authz | covered | local-only: `./smokes/security/ec2-vpc-condition-keys-smoke.sh` — **local stricter**: real AWS allowed CreateSecurityGroup under CreateAction=CreateVpc (2026-12-01); do not treat as AWS-identical · [parity-cut-suites.md](parity-cut-suites.md) |
| `ec2:AuthorizeSecurityGroupEgress` / `DeleteSecurityGroup` with `ec2:Vpc` + `ec2:ResourceTag` | happy | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| `ec2:CreateTags` / `DeleteTags` with `ec2:Vpc` + `ec2:ResourceTag` + `aws:ResourceTag` on SG | happy | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| `ec2:CreateTags` on untagged SG denied by ResourceTag conditions | sad/authz | covered | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| `ec2:CreateTags` / `DeleteTags` / TagSpecifications reject user `aws:`-prefixed keys | sad/other | covered | `./smokes/security/ec2-reserved-tag-keys-smoke.sh` · [#825](https://github.com/kgz/stackwrangler/issues/825) |
| `ec2:CreateTags` with a normal key still succeeds | happy | covered | `./smokes/security/ec2-reserved-tag-keys-smoke.sh` |
| `kms:ViaService` / service-origin `aws:SourceArn` / `aws:SourceAccount` (S3 SSE-KMS); EC2 instance-profile PassRole | happy + sad/authz | covered | `./smokes/security/service-origin-condition-keys-smoke.sh` |
| `kms:ViaService` + `kms:ResourceAliases` (Secrets Manager / SSM SecureString CMK alias) | happy + sad/authz | covered | `./smokes/security/kms-via-secrets-aliases-smoke.sh` |
| Access key → account (`AWSBOX_ACCOUNT_IDS`) | happy | covered | `./smokes/security/multi-account-smoke.sh` · [multi-account.md](multi-account.md) |
| Runtime key → account map (`GET`/`PUT /_awsl/accounts`: map + restore without recreate; invalid entry → 400) | happy + sad/other | covered | `./smokes/parity/checks/fms-sg-common-local.sh` (`./bin/parity run --id fms-sg-common-local --target local`) · [multi-account.md](multi-account.md) · [#1004](https://github.com/kgz/stackwrangler/issues/1004) |
| S3 bucket and IAM role in A hidden from B | sad/authz | covered | `./smokes/security/multi-account-smoke.sh` |
| `sts:AssumeRole` role in B trusts `arn:aws:iam::<A>:root` + `sts:ExternalId`; user in A assumes | happy | covered | `./smokes/security/multi-account-smoke.sh` |
| AssumeRole without ExternalId / from account C / user missing `sts:AssumeRole` | sad/authz | covered | `./smokes/security/multi-account-smoke.sh` |
| Trust `StringEquals` `aws:PrincipalOrgID` does not allow | sad/authz | covered | `./smokes/security/multi-account-smoke.sh` |
| Cross-account resource policy Allow | sad/authz | covered | `./smokes/security/resource-policy-cross-account-smoke.sh` |
| Real AWS: deny-user + empty role simulate PutObject | sad/authz | covered | `./smokes/parity/aws-parity-iam-denied.sh` (~$0; default creds) · [docs/aws-parity-agent-iam.md](aws-parity-agent-iam.md) |
| Parity (local + real): NLB TCP listener → instance target healthy, serves run marker | happy | covered | `./smokes/parity/aws-parity-nlb-dataplane.sh` (local verified; real ≈$0.02, needs approval) · [aws-parity-networking.md](aws-parity-networking.md) · [#980](https://github.com/kgz/stackwrangler/issues/980) |
| Parity (local + real): NLB deregistered target no longer served | sad/other | covered | `./smokes/parity/aws-parity-nlb-dataplane.sh` · [#980](https://github.com/kgz/stackwrangler/issues/980) |
| Parity (local + real): private hosted zone ↔ VPC association (`ListHostedZonesByVPC`, associate/disassociate) | happy | covered | `./smokes/parity/aws-parity-r53-private-zone.sh` (local verified; real $0 if deleted <12h, needs approval) · [#980](https://github.com/kgz/stackwrangler/issues/980) |
| Parity (local + real): disassociate last VPC → `LastVPCAssociation`; non-empty zone delete → `HostedZoneNotEmpty` | sad/other | covered | `./smokes/parity/aws-parity-r53-private-zone.sh` · [#980](https://github.com/kgz/stackwrangler/issues/980) |
| Parity (local + real): ECS_CLUSTER user-data instance registers; EC2 service task RUNNING on it | happy | covered | `./smokes/parity/aws-parity-ecs-ec2.sh` (local verified; real ≈$0.01, needs approval) · [#980](https://github.com/kgz/stackwrangler/issues/980) |
| Parity (local + real): EC2-only bridge task def with `--launch-type FARGATE` → `InvalidParameterException` | sad/other | covered | `./smokes/parity/aws-parity-ecs-ec2.sh` · [#980](https://github.com/kgz/stackwrangler/issues/980) |
| Parity teardown leaves no tagged resources / no new EIP (fails loudly otherwise) | sad/other | covered | `PARITY_LEFTOVER_CHECK` in the three `aws-parity-*` scripts above · [parity-suites.md](parity-suites.md) |
| Lambda MemorySize → Docker mem_limit; REPORT Max Memory Used from cgroup peak | happy | covered | `./smokes/lambda/lambda-memory-limit-smoke.sh` · [#688](https://github.com/kgz/stackwrangler/issues/688) |
| Lambda MemorySize → Docker NanoCpus (1769 MB = 1 vCPU, host-capped) | happy | covered | `./smokes/lambda/lambda-memory-limit-smoke.sh` · [#689](https://github.com/kgz/stackwrangler/issues/689) |
| Lambda allocate past MemorySize → Runtime.OutOfMemory | sad/other | covered | `./smokes/lambda/lambda-memory-limit-smoke.sh` · [#688](https://github.com/kgz/stackwrangler/issues/688) |
| Lambda cold-start REPORT includes Init Duration; Billed Duration includes it | happy | covered | `./smokes/lambda/lambda-init-duration-smoke.sh` · [#690](https://github.com/kgz/stackwrangler/issues/690) |
| Lambda warm REPORT has no Init Duration | sad/other | covered | `./smokes/lambda/lambda-init-duration-smoke.sh` · [#690](https://github.com/kgz/stackwrangler/issues/690) |
| Lambda invoke hello (basic role) | happy | covered | `./smokes/lambda/lambda-smoke.sh` |
| Lambda deploy zip | happy | covered | `./smokes/lambda/lambda-deploy-smoke.sh` |
| Lambda console create + Code Format then Deploy | ui | covered | `console/e2e/lambda-create-code.spec.ts` · [#351](https://github.com/kgz/stackwrangler/issues/351)/[#482](https://github.com/kgz/stackwrangler/issues/482) |
| Lambda UpdateFunctionCode after PERSISTENCE recreate (code missing → Failed) | happy | covered | `./smokes/lambda/lambda-persist-update-smoke.sh` · [#713](https://github.com/kgz/stackwrangler/issues/713) |
| Lambda delete-function after PERSISTENCE recreate with no version manager | sad/other | covered | `./smokes/lambda/lambda-persist-update-smoke.sh` (wipe `s3_bodies` → Failed → delete) · [#713](https://github.com/kgz/stackwrangler/issues/713) |
| Lambda PERSISTENCE recreate keeps Active + invoke (bodies intact; multi-fn / published / ESM) | happy | covered | `./smokes/lambda/lambda-persist-restore-smoke.sh` · [#751](https://github.com/kgz/stackwrangler/issues/751) |
| **Lambda role missing `s3:PutObject` → AccessDenied** | sad/authz | covered | `./smokes/lambda/lambda-authz-smoke.sh` |
| Lambda role trust `aws:SourceAccount` = function account → CreateFunction ok; other account → refused; plain trust ok | happy + sad/authz | covered | `./smokes/lambda/lambda-trust-condition-smoke.sh` |
| Lambda role trust `aws:SourceArn` = function ARN → CreateFunction ok; other ARN → refused | happy + sad/authz | covered | `./smokes/lambda/lambda-trust-sourcearn-smoke.sh` |
| Scheduler target RoleArn trust `aws:SourceAccount` / `aws:SourceArn` (schedule-group); mismatch → DLQ | happy + sad/authz | covered | `./smokes/messaging/scheduler-trust-sourcearn-smoke.sh` |
| REST API import from OpenAPI + `aws_proxy` public route | happy | covered | `./smokes/apigw/apigw-rest-smoke.sh` · [apigw-rest.md](apigw-rest.md) |
| REST REQUEST authorizer Allow → handler gets context | happy | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST authorizer, no token → 401 | sad/authz | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST authorizer Deny → 403 | sad/authz | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST unknown route → 403 | sad/other | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST custom domain + base-path mapping | happy | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST request via custom domain (root mapping, local DNS) | happy | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST request via custom domain named base path | happy | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST custom domain unmapped prefix → 403 Forbidden | sad/other | covered | `./smokes/apigw/apigw-rest-smoke.sh` |
| REST `x-api-key` valid key (minted by Lambda: CreateApiKey + CreateUsagePlanKey + GetUsagePlans) → 200 | happy | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` · [apigw-rest.md](apigw-rest.md#api-keys-and-usage-plans) |
| REST `apiKeySource` AUTHORIZER (`usageIdentifierKey`) | happy | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` |
| REST `apiKeyRequired` with no key / unknown key / disabled key → 403 | sad/authz | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` |
| REST revoked key (DeleteApiKey) → 403 | sad/authz | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` |
| REST usage plan throttle (rate/burst) → 429 | sad/other | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` |
| REST usage plan quota → 429 | sad/other | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` |
| `apigateway:POST` on `/apikeys` denied for a role (CreateApiKey) | sad/authz | covered | `./smokes/apigw/apigw-usage-plan-smoke.sh` · [#311](https://github.com/kgz/awsl/issues/311) |
| Deploy role scoped to one REST API: `create-deployment` / `create-stage` / `create-authorizer` allowed | happy | covered | `./smokes/apigw/apigw-iam-smoke.sh` · [#311](https://github.com/kgz/awsl/issues/311) |
| Deploy role denied on another REST API (`/restapis/*`) | sad/authz | covered | `./smokes/apigw/apigw-iam-smoke.sh` |
| Deploy role denied on `/domainnames` and v2 `/apis` without those resources | sad/authz | covered | `./smokes/apigw/apigw-iam-smoke.sh` |
| `apigateway:PUT` on `/tags/*` required to tag an API key; allowed with PUT | sad/authz + happy | covered | `./smokes/apigw/apigw-iam-smoke.sh` |
| Role with `/domainnames` can `create-domain-name`; role with v2 `/apis` can `create-api` | happy | covered | `./smokes/apigw/apigw-iam-smoke.sh` |
| REST usage plan `get-usage` / per-stage throttle | happy | missing | [#309](https://github.com/kgz/awsl/issues/309) |
| REST `HTTP_PROXY` forwards curl `-d` form-urlencoded body bytes unchanged to the backend | happy | covered | `./smokes/apigw/apigw-proxy-body-smoke.sh` · [apigw-rest.md](apigw-rest.md) · [#364](https://github.com/kgz/awsl/issues/364) |
| REST `HTTP_PROXY` via VPC link to internal NLB to ECS task, path param + injected header at backend | happy | covered | `./smokes/apigw/apigw-nlb-ecs-smoke.sh` phase A · [apigw-rest.md](apigw-rest.md) |
| REST VPC_LINK to NLB with stopped/unhealthy target → 5xx | sad | covered | `./smokes/apigw/apigw-nlb-ecs-smoke.sh` phase A |
| ECS awsvpc `describe-tasks` privateIPv4Address inside subnet CIDR and equals container VPC IP; that address reachable on the VPC | happy | covered | `./smokes/apigw/apigw-nlb-ecs-smoke.sh` · [#268](https://github.com/kgz/awsl/issues/268) |
| REST `HTTP_PROXY` straight to an ECS awsvpc task, path param + injected service token reach backend | happy | covered | `./smokes/apigw/apigw-nlb-ecs-smoke.sh` |
| REST no token / Deny authorizer: backend receives nothing | sad/authz | covered | `./smokes/apigw/apigw-nlb-ecs-smoke.sh` |
| REST backend task stopped → API 5xx (AWS 504/503, emulator 500) | sad/other | covered | `./smokes/apigw/apigw-nlb-ecs-smoke.sh` |
| VPC Lambda → host service by mapped hostname | happy | covered | `./smokes/lambda/lambda-vpc-smoke.sh` · [lambda-vpc.md](lambda-vpc.md) |
| VPC Lambda → unmapped hostname → ENOTFOUND | sad/other | covered | `./smokes/lambda/lambda-vpc-smoke.sh` |
| Non-VPC Lambda blocked from mapped private hosts | sad/other | covered | `./smokes/lambda/lambda-vpc-smoke.sh` · [#187](https://github.com/kgz/awsl/issues/187) |
| `down`/`up` drops stale `localemu-vpc-*`; same CIDR VPC Lambda invoke works | happy | covered | `./smokes/networking/vpc-network-lifecycle-smoke.sh` · [#479](https://github.com/kgz/stackwrangler/issues/479) · [lambda-vpc.md](lambda-vpc.md) |
| CreateVpc fails + rolls back when Docker bridge is not ready | sad/other | covered | `./smokes/networking/vpc-network-lifecycle-smoke.sh` (stubbed bridge create) · [#479](https://github.com/kgz/stackwrangler/issues/479) |
| Lambda reads per-stage secret → OAuth client-credentials token → POST to external HTTP API | happy | covered | `./smokes/lambda/lambda-secret-oauth-smoke.sh` |
| Lambda stage isolation (stage=b uses b's secret) and env-var base URL drives the call | happy | covered | `./smokes/lambda/lambda-secret-oauth-smoke.sh` |
| Lambda role missing `secretsmanager:GetSecretValue` → fails, external API sees no request | sad/authz | covered | `./smokes/lambda/lambda-secret-oauth-smoke.sh` |
| Lambda OAuth wrong client secret → 401, document not posted | sad/other | covered | `./smokes/lambda/lambda-secret-oauth-smoke.sh` |
| Lambda role missing other actions | sad/authz | missing | extend `lambda-authz-smoke.sh` / [#150](https://github.com/kgz/awsl/issues/150) |
| ECS run-task + HTTP reachable | happy | covered | `./smokes/compute/ecs-smoke.sh` |
| ECS two awsvpc tasks same containerPort/hostPort 8080 both RUNNING on distinct ENI IPs; DescribeTasks networkBindings; no Docker host PortBindings | happy | covered | `./smokes/compute/ecs-awsvpc-same-port-smoke.sh` · [#769](https://github.com/kgz/stackwrangler/issues/769) |
| ECS `delete-cluster` → INACTIVE omitted from `list-clusters`; describe still returns it | happy | covered | `./smokes/compute/ecs-inactive-cluster-smoke.sh` · [#401](https://github.com/kgz/stackwrangler/issues/401) |
| **ECS task role missing `s3:PutObject` → AccessDenied** | sad/authz | covered | `./smokes/compute/ecs-authz-smoke.sh` |
| ECS secrets `valueFrom` (ASM JSON key + SSM) via execution role | happy | covered | `./smokes/compute/ecs-taskdef-smoke.sh` |
| **ECS execution role deny GetSecretValue → ResourceInitializationError** | sad/authz | covered | `./smokes/compute/ecs-taskdef-smoke.sh` |
| ECS `networkMode: host` + portMappings listens on host | happy | covered | `./smokes/compute/ecs-taskdef-smoke.sh` |
| ECS `networkMode: host` task role: creds on host 127.0.0.1 (`AWS_CONTAINER_CREDENTIALS_FULL_URI`), endpoint on loopback, no DNAT | happy | covered | `./smokes/compute/ecs-host-creds-smoke.sh` |
| ECS host task without a role gets no credentials env; another task id → 404 | sad/authz | covered | `./smokes/compute/ecs-host-creds-smoke.sh` |
| ECS EC2 task with only `memoryReservation` bursts above reservation without OOM (#715) | happy | covered | `./smokes/compute/ecs-soft-memory-smoke.sh` |
| ECS task with hard `memory` + soft `memoryReservation` sets both Docker HostConfig fields (#715) | sad | covered | `./smokes/compute/ecs-soft-memory-smoke.sh` |
| ECS awsvpc task gets `https://localemu.awsbox:4566` + CA env; DenyNonSSL bucket allows task GetObject | happy | covered | `./smokes/compute/ecs-secure-transport-smoke.sh` · [#687](https://github.com/kgz/stackwrangler/issues/687) |
| ECS task role over plain `http://` GetObject denied by bucket `aws:SecureTransport=false` Deny | sad/authz | covered | `./smokes/compute/ecs-secure-transport-smoke.sh` · [#687](https://github.com/kgz/stackwrangler/issues/687) |
| ECS task-def `SSL_CERT_FILE` (and other CA env) preserved; injection uses setdefault | happy | covered | `./smokes/compute/ecs-secure-transport-smoke.sh` · [#764](https://github.com/kgz/stackwrangler/issues/764) |
| ECS awsvpc + official `php:8.x-cli` (SDK only) DynamoDB GetItem via injected https `AWS_ENDPOINT_URL` (PHP_INI_SCAN_DIR / zz-awsbox-ca.ini) | happy | covered | `./smokes/compute/ecs-php-endpoint-ca-smoke.sh` · [#771](https://github.com/kgz/stackwrangler/issues/771) |
| ECS awsvpc + official Temurin JRE (SDK only) DynamoDB GetItem via injected https `AWS_ENDPOINT_URL` (JAVA_TOOL_OPTIONS PKCS12) | happy | covered | `./smokes/compute/ecs-java-endpoint-ca-smoke.sh` · [#771](https://github.com/kgz/stackwrangler/issues/771) |
| Lambda injects PHP_INI_SCAN_DIR + Java truststore mount/env with https endpoint | happy | covered | `./smokes/lambda/lambda-secure-transport-smoke.sh` · [#771](https://github.com/kgz/stackwrangler/issues/771) |
| Lambda PHP custom-runtime (`provided.al2023` Image) DynamoDB GetItem via injected https `AWS_ENDPOINT_URL` (PHP_INI_SCAN_DIR / zz-awsbox-ca.ini; no image-baked CA) | happy | covered | `./smokes/lambda/lambda-php-endpoint-ca-smoke.sh` · [#778](https://github.com/kgz/stackwrangler/issues/778) |
| ECS private awsvpc + tight egress SG + VPCEs: task-role creds + `AWS_ENDPOINT_URL` / S3 GetObject | happy | covered | `./smokes/compute/ecs-sg-creds-endpoint-smoke.sh` · [#686](https://github.com/kgz/stackwrangler/issues/686) |
| ECS tight egress SG without VPCEs: creds still work; `AWS_ENDPOINT_URL` times out | sad/other | covered | `./smokes/compute/ecs-sg-creds-endpoint-smoke.sh` · [#686](https://github.com/kgz/stackwrangler/issues/686) |
| Lambda `https://localemu.awsbox:4566` + CA env/mount (incl. PHP ini + Java PKCS12); DenyNonSSL bucket allows role GetObject | happy | covered | `./smokes/lambda/lambda-secure-transport-smoke.sh` · [#696](https://github.com/kgz/stackwrangler/issues/696) / [#771](https://github.com/kgz/stackwrangler/issues/771) (from [#687](https://github.com/kgz/stackwrangler/issues/687)) |
| EC2 instance containers get same https `AWS_ENDPOINT_URL` + CA as ECS/Lambda | happy | covered | wiring in `localemu-patches/init/start.d/20-ec2-imds.py` · [#696](https://github.com/kgz/stackwrangler/issues/696) (no dedicated EC2 DenyNonSSL smoke; Lambda smoke covers SecureTransport path) |
| ECS container create failure → STOPPED + stoppedReason | sad/other | covered | `./smokes/compute/ecs-taskdef-smoke.sh` |
| ECS task-def `entryPoint` overrides image ENTRYPOINT | happy | covered | `./smokes/compute/ecs-taskdef-smoke.sh` (#685) |
| ECS task-def `user` (`1000:1000`) → docker Config.User / process uid | happy | covered | `./smokes/compute/ecs-taskdef-smoke.sh` (#711) |
| ECS persist reconcile: missing container → STOPPED + resources freed; stopped container resumed | happy | covered | `./smokes/compute/ecs-persist-reconcile-smoke.sh` · [#716](https://github.com/kgz/stackwrangler/issues/716) |
| ECS ghost stop-task finishes STOPPED (not stuck DEACTIVATING) and new host-mode task places | sad/other | covered | `./smokes/compute/ecs-persist-reconcile-smoke.sh` · [#716](https://github.com/kgz/stackwrangler/issues/716) |
| ECR console Private repositories list + empty + detail | ui | covered | `console/e2e/ecr-repositories.spec.ts` · [#217](https://github.com/kgz/stackwrangler/issues/217) |
| ECR create-repository + `get-login-password` + docker login/push/pull `repositoryUri` hostname + `127.0.0.1:5000/<repo>` | happy | covered | `./smokes/compute/ecr-smoke.sh` · [#218](https://github.com/kgz/awsl/issues/218) |
| ECR `docker push` of BuildKit OCI image index (provenance) → `describe-images` / `batch-get-image` | happy | covered | `./smokes/compute/ecr-smoke.sh` · [#683](https://github.com/kgz/stackwrangler/issues/683) |
| ECR LocalEmu restart (`PERSISTENCE=0`) keeps registry blobs; catalog resync restores tags without re-push | happy | covered | `./smokes/compute/ecr-smoke.sh` · [#684](https://github.com/kgz/stackwrangler/issues/684) |
| ECR `delete-repository` + `create-repository` adopts tags still in the local registry | happy | covered | `./smokes/compute/ecr-smoke.sh` · [#684](https://github.com/kgz/stackwrangler/issues/684) |
| ECS task image `<account>.dkr.ecr.<region>.amazonaws.com/<repo>:<tag>` with `ecr:BatchGetImage` on that repository ARN | happy | covered | `./smokes/compute/ecr-smoke.sh` · [#709](https://github.com/kgz/stackwrangler/issues/709) |
| **ECS execution role scoped to one repository ARN → denied pull of another repo** | sad/authz | covered | `./smokes/compute/ecr-smoke.sh` · [#709](https://github.com/kgz/stackwrangler/issues/709) |
| **ECS execution role without `ecr:BatchGetImage` → task STOPPED** | sad/authz | covered | `./smokes/compute/ecr-smoke.sh` |
| Lambda `PackageType=Image` ECR pull with `ecr:BatchGetImage` | happy | covered | `./smokes/lambda/lambda-ecr-smoke.sh` |
| **Lambda image role without `ecr:BatchGetImage` → cold start fails** | sad/authz | covered | `./smokes/lambda/lambda-ecr-smoke.sh` |
| ECS in-container SDK via 169.254 creds URI (`AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` → DNAT → LocalEmu; empty task role PutObject AccessDenied; no host-side cred fetch) | sad/authz | covered | `./smokes/compute/ecs-authz-smoke.sh` |
| ECS `bridge` task role on image **without** iptables (sidecar DNAT; no host iptables) | sad/authz | covered | `./smokes/compute/ecs-bridge-no-iptables-authz-smoke.sh` · [#254](https://github.com/kgz/stackwrangler/issues/254) |
| Public hosted zone + UPSERT A / A-alias / CNAME; `list-resource-record-sets` | happy | covered | `./smokes/networking/route53-smoke.sh` · [r53.md](r53.md) |
| Public zone A resolves from the host via published DNS port (no `docker exec`) | happy | covered | `./smokes/networking/route53-smoke.sh` · [r53.md](r53.md) · [#300](https://github.com/kgz/stackwrangler/issues/300) |
| Public zone names resolve via `dig @127.0.0.1` inside LocalEmu | happy | covered | `./smokes/networking/route53-smoke.sh` |
| Profile `local` `route53 list-hosted-zones` includes the public zone | happy | covered | `./smokes/networking/route53-smoke.sh` |
| Private zone create without `HostedZoneConfig.Comment` still works alongside public | happy | covered | `./smokes/networking/route53-smoke.sh` · [#681](https://github.com/kgz/stackwrangler/issues/681) |
| **`route53:ListHostedZones` explicit deny** (public smoke) | sad/authz | covered | `./smokes/networking/route53-smoke.sh` |
| Private zone CNAME → internal NLB resolves and connects from ECS in the associated VPC | happy | covered | `./smokes/networking/r53-private-smoke.sh` · [r53-private.md](r53-private.md) |
| Private zone alias to ALB returns the ALB addresses | happy | covered | `./smokes/networking/r53-private-smoke.sh` |
| Private zone alias to API Gateway custom domain resolves and connects from ECS | happy | covered | `./smokes/networking/r53-private-smoke.sh` · [r53-private.md](r53-private.md) · [#300](https://github.com/kgz/stackwrangler/issues/300) |
| Private zone A and AAAA from the associated VPC | happy | covered | `./smokes/networking/r53-private-smoke.sh` |
| EC2 in the associated VPC resolves the private zone | happy | covered | `./smokes/networking/r53-private-smoke.sh` |
| Private names from an unassociated VPC | sad/other | covered | `./smokes/networking/r53-private-smoke.sh` |
| **`route53:ListHostedZones` explicit deny** | sad/authz | covered | `./smokes/networking/r53-private-smoke.sh` |
| Lambda `VpcConfig` private DNS associated vs unassociated VPC | happy | covered | `./smokes/networking/r53-lambda-private-dns-smoke.sh` · [#245](https://github.com/kgz/stackwrangler/issues/245) |
| Console lists private hosted zone from CLI | happy | covered | console `/route53/hosted-zones` · `r53-lambda-private-dns-smoke.sh` list check · [#245](https://github.com/kgz/stackwrangler/issues/245) |
| ECS host/bridge service+task omit empty `networkConfiguration` | happy | covered | `./smokes/compute/ecs-empty-networkconfig-smoke.sh` · [#708](https://github.com/kgz/stackwrangler/issues/708) |
| ECS EC2 bridge service behind an internal NLB (2 tasks) | happy | covered | `./smokes/compute/ecs-ec2-smoke.sh` |
| ECS task killed → replaced and re-registered in the target group | happy | covered | `./smokes/compute/ecs-ec2-smoke.sh` |
| ECS container instance from an ASG + launch template | happy | covered | `./smokes/compute/ecs-ec2-smoke.sh` |
| ASG create + set-desired-capacity 2 + describe shows 2 instances | happy | covered | `./smokes/compute/autoscaling-smoke.sh` · [batch-stubs.md](batch-stubs.md) |
| Application Auto Scaling register/describe DynamoDB RCU target | happy | covered | `./smokes/compute/application-autoscaling-smoke.sh` |
| Batch compute environment + job queue create/describe | happy | covered | `./smokes/compute/batch-smoke.sh` |
| Elastic Beanstalk create/describe application | happy | covered | `./smokes/compute/elasticbeanstalk-smoke.sh` |
| App Runner list-services / list-connections (empty stub) | happy | covered | `./smokes/compute/apprunner-smoke.sh` |
| Batch / Beanstalk / App Runner / ASG authz deny | sad/authz | missing | [#334](https://github.com/kgz/awsl/issues/334) |
| App Runner CreateService + traffic | happy | missing | [#335](https://github.com/kgz/awsl/issues/335) |
| Batch SubmitJob dataplane | happy | missing | [#335](https://github.com/kgz/awsl/issues/335) |
| Elastic Beanstalk environment provision | happy | missing | [#335](https://github.com/kgz/awsl/issues/335) |
| ECS `CODE_DEPLOY` service starts blue tasks behind the listener | happy | covered | `./smokes/compute/ecs-ec2-smoke.sh` |
| ECS CodeDeploy blue/green: v2 on green, listener swap, blue stopped | happy | covered | `./smokes/compute/ecs-ec2-smoke.sh`, `./smokes/compute/codedeploy-smoke.sh` |
| ECS CodeDeploy revision names a missing task definition → Failed | sad/other | covered | `./smokes/compute/ecs-ec2-smoke.sh`, `./smokes/compute/codedeploy-smoke.sh` |
| CodeDeploy Lambda app + canary deployment config + create-deployment Succeeded | happy | covered | control plane only: `./smokes/compute/codedeploy-smoke.sh` |
| CodeDeploy Lambda canary alias weight shift | happy | missing | [#340](https://github.com/kgz/awsl/issues/340) |
| CodeDeploy deny create-application → AccessDenied | sad/authz | covered | `./smokes/compute/codedeploy-authz-smoke.sh` · [#341](https://github.com/kgz/awsl/issues/341) |
| **ECS deny `ecs:CreateService` → AccessDenied** | sad/authz | covered | `./smokes/compute/ecs-ec2-smoke.sh` |
| EC2 running + user-data file | happy | covered | `./smokes/compute/ec2-smoke.sh` |
| EC2 IMDSv2 instance-profile reads secret | happy | covered | `./smokes/compute/ec2-imds-smoke.sh` |
| EC2 instance-profile missing GetSecretValue → AccessDenied | sad/authz | covered | `./smokes/compute/ec2-imds-smoke.sh` |
| SSM SendCommand AWS-RunShellScript returns stdout | happy | covered | `./smokes/compute/ec2-imds-smoke.sh` |
| SSM SendCommand without ssm:SendCommand → AccessDenied | sad/authz | covered | `./smokes/compute/ec2-imds-smoke.sh` |
| Default VPC has an attached IGW and a `0.0.0.0/0` route on its main route table | happy | covered | `./smokes/networking/ec2-default-vpc-igw-smoke.sh` |
| Private subnet with no `0.0.0.0/0` cannot reach a public host | sad/other | covered | `./smokes/networking/vpc-routing-smoke.sh` · [vpc-routing.md](vpc-routing.md) |
| Private subnet reaches a public host via an HTTP proxy over peering | happy | covered | `./smokes/networking/vpc-routing-smoke.sh` |
| VPC peering both ways; deleting one route breaks that direction | sad/other | covered | `./smokes/networking/vpc-routing-smoke.sh` · Lambda: `./smokes/networking/vpc-egress-smoke.sh` |
| NAT gateway `0.0.0.0/0` restores egress | happy | covered | `./smokes/networking/vpc-routing-smoke.sh` |
| VPC Lambda private subnet: public host blocked; S3 only via GW endpoint; peer OK; IGW restores; routes replay after restart | happy + sad/other | covered | `./smokes/networking/vpc-egress-smoke.sh` · [vpc-routing.md](vpc-routing.md) · slice `examples/serverless-v3-rest/slices/egress/` |
| Attach/DetachInternetGateway keeps the same `localemu-vpc-*` Docker network id | happy | covered | `./smokes/networking/vpc-egress-smoke.sh` · [#386](https://github.com/kgz/awsl/issues/386) |
| ECS `bridge` task joins subnet VPC (`localemu-vpc-*`) and keeps default bridge | happy | covered | `./bin/vpc-egress-bridge-check.sh` (from `vpc-egress-smoke.sh`) · [#230](https://github.com/kgz/awsl/issues/230) |
| Private ECS task reaches a public host only through an egress proxy (`HTTP_PROXY`) | happy | covered | `./smokes/networking/egress-proxy-smoke.sh` |
| Same task with proxy env unset cannot reach the public host directly | sad/other | covered | `./smokes/networking/egress-proxy-smoke.sh` |
| Egress proxy allowlist refuses another host (task sees 403) | sad/authz | covered | `./smokes/networking/egress-proxy-smoke.sh` |
| Private ECS task reaches the emulator endpoint without the proxy (`NO_PROXY`) | happy | covered | `./smokes/networking/egress-proxy-smoke.sh` · [#269](https://github.com/kgz/awsl/issues/269) |
| Non-root image in private subnet (no default route) cannot reach a public host | sad/other | covered | `./smokes/networking/egress-proxy-smoke.sh` · [#270](https://github.com/kgz/awsl/issues/270) |
| ECS `awsvpc` task is not on the default docker bridge (`ip route` / networks) | sad/other | covered | `./smokes/networking/egress-proxy-smoke.sh` · [#271](https://github.com/kgz/awsl/issues/271) |
| Interface VPCE `PrivateDnsEnabled`: service hostname resolves in-VPC and call reaches awsbox (ecr/logs/ssm/sts/ecs) | happy | covered | `./smokes/networking/vpce-private-dns-smoke.sh` · [vpce-private-dns.md](vpce-private-dns.md) |
| Same service hostname from another VPC does not resolve to that endpoint IP | sad/other | covered | `./smokes/networking/vpce-private-dns-smoke.sh` |
| Gateway endpoint prefix-list route | sad/other | covered | `./smokes/networking/vpc-egress-smoke.sh` · [#230](https://github.com/kgz/awsl/issues/230) |
| SG allows TCP only from SG A: EC2 and ECS in A connect, B refused | happy | covered | `./smokes/networking/sg-enforcement-smoke.sh` · [sg-enforcement.md](sg-enforcement.md) |
| ECS awsvpc alpine/nginx without iptables: SG_IN/SG_OUT via awsbox-rt sidecar on private subnet (no default route / no public egress) | happy | covered | `./smokes/networking/ecs-awsvpc-no-iptables-sg-smoke.sh` · [#282](https://github.com/kgz/stackwrangler/issues/282) |
| ECS awsvpc no-iptables SG B client timed out by target SG_IN; public wget fails | sad/other | covered | `./smokes/networking/ecs-awsvpc-no-iptables-sg-smoke.sh` · [#282](https://github.com/kgz/stackwrangler/issues/282) |
| ALB in SG A; target admits 8080 only from A → healthy + listener forward; peer outside A refused; empty SG ref unchanged | happy | covered | `./smokes/networking/elbv2-sg-member-smoke.sh` · [#768](https://github.com/kgz/stackwrangler/issues/768) |
| SG rule revoke/authorize updates a running target | sad/other | covered | `./smokes/networking/sg-enforcement-smoke.sh` |
| Prefix list and CIDR allow one address and refuse another | happy | covered | `./smokes/networking/sg-enforcement-smoke.sh` |
| Prefix-list SG rule Description round-trips on describe | happy | covered | `./smokes/networking/sg-prefixlist-description-smoke.sh` · [#682](https://github.com/kgz/stackwrangler/issues/682) |
| RDS on a subnet allows 5432 only from SG A | happy | covered | `./smokes/networking/sg-enforcement-smoke.sh` |
| NLB path sees client IP at the target SG (app port allows client or proxy only; peer direct refused) | happy | covered | `./smokes/networking/elbv2-nlb-client-ip-sg-smoke.sh` · [#236](https://github.com/kgz/awsl/issues/236) |
| NLB target SG refuses a direct peer while NLB from the allowed client/proxy succeeds | sad/other | covered | `./smokes/networking/elbv2-nlb-client-ip-sg-smoke.sh` · [#236](https://github.com/kgz/awsl/issues/236) |
| VPC Lambda traffic filtered by its security groups | sad/other | covered | `./smokes/networking/sg-enforcement-smoke.sh` · [sg-enforcement.md](sg-enforcement.md) · [#237](https://github.com/kgz/awsl/issues/237) |
| Console label for a VPC ID and an NLB ARN glob | happy | covered | `./smokes/account/labels-smoke.sh` · [labels.md](labels.md) |
| `GET /_awsl/labels` | happy | covered | `./smokes/account/labels-smoke.sh` |
| Labels file missing → empty `GET /_awsl/labels` and no console label | sad/other | covered | `./smokes/account/labels-smoke.sh` |
| Lambda reads one secret → call log exactly one `secretsmanager:GetSecretValue` | happy | covered | `./smokes/security/api-call-log-smoke.sh` · [#194](https://github.com/kgz/stackwrangler/issues/194) |
| AccessDenied call recorded with denying policy/reason | sad/authz | covered | `./smokes/security/api-call-log-smoke.sh` |
| `GET /_awsl/calls?workload=…` + `./bin/stackwrangler calls` | happy | covered | `./smokes/security/api-call-log-smoke.sh` |
| Assertion helper: function made no `secretsmanager:*` / `s3:*` | happy | covered | `smokes/lib/api_call_log_assert.py` · `smokes/lib/api-call-log.sh` |
| ECS task role session → call log `ecs-task-<id>` GetSecretValue | happy | covered | `./smokes/security/api-call-log-ecs-cli-smoke.sh` · [#602](https://github.com/kgz/stackwrangler/issues/602) (needs [#194](https://github.com/kgz/stackwrangler/issues/194)) |
| CLI profile IAM user → call log `user/<name>` GetSecretValue | happy | covered | `./smokes/security/api-call-log-ecs-cli-smoke.sh` · [#602](https://github.com/kgz/stackwrangler/issues/602) |
| Two awsvpc ECS tasks on one host: direct ENI works | happy | covered | `./smokes/networking/ecs-hairpin-smoke.sh` · [ecs-hairpin.md](ecs-hairpin.md) · [#181](https://github.com/kgz/awsl/issues/181) |
| Same-host peer→NLB VIP fails under host DNAT (AWS-like hairpin) | sad/other | covered | `./smokes/networking/ecs-hairpin-smoke.sh` · [ecs-hairpin.md](ecs-hairpin.md) · [#181](https://github.com/kgz/awsl/issues/181) |
| NLB TCP :443 → two instance targets | happy | covered | `./smokes/networking/elbv2-smoke.sh` · [elbv2.md](elbv2.md) |
| Internal NLB :10080 → two target ports; closed on the edge address | happy | covered | `./smokes/networking/elbv2-smoke.sh` |
| NLB target sees the client source IP | happy | covered | `./smokes/networking/elbv2-smoke.sh` |
| NLB TLS listener forwards after termination | happy | covered | `./smokes/networking/elbv2-smoke.sh` |
| ALB host + path → TG-A, other requests → default TG | happy | covered | `./smokes/networking/elbv2-smoke.sh` |
| ALB fixed-response 404 default + `/svc/*` forward; ModifyListener redirect then forward | happy | covered | `./smokes/networking/elbv2-nonforward-default-smoke.sh` · [#767](https://github.com/kgz/stackwrangler/issues/767) |
| ALB rule url-rewrite + host-header-rewrite; DescribeRules / ResetTransforms | happy | covered | `./smokes/networking/elbv2-rule-transforms-smoke.sh` · [#766](https://github.com/kgz/stackwrangler/issues/766) |
| ALB rule url-rewrite + redirect Location / fixed-response after transform | happy | covered | `./smokes/networking/elbv2-rule-transforms-smoke.sh` · [#816](https://github.com/kgz/stackwrangler/issues/816) |
| LB DNS from a VPC instance and from the host | happy | covered | `./smokes/networking/elbv2-smoke.sh` |
| Unhealthy NLB target receives no new connections | sad/other | covered | `./smokes/networking/elbv2-smoke.sh` |
| ELBv2 `RegisterTargets` preserves `host_override` / bridge dial | happy | covered | `./smokes/networking/elbv2-host-override-register-smoke.sh` · [#603](https://github.com/kgz/awsl/issues/603) |
| ELBv2 persist restart: internal HTTPS ALB + rule + target survive LocalEmu restart | happy | covered | `./smokes/networking/elbv2-persist-restart-smoke.sh` · [#770](https://github.com/kgz/stackwrangler/issues/770) · [elbv2.md](elbv2.md) · [dev-mode.md](dev-mode.md) |
| ACM persist restart: imported + requested certs still listed and the restored HTTPS listener presents it (handshake verified against the cert, no `-k`) | happy | covered | `./smokes/networking/elbv2-persist-restart-smoke.sh` · [#809](https://github.com/kgz/stackwrangler/issues/809) · [acm.md](acm.md) · [dev-mode.md](dev-mode.md) |
| **ELBv2 deny-user CreateLoadBalancer → AccessDenied** | sad/authz | covered | `./smokes/networking/elbv2-smoke.sh` |
| ELBv2 console list / listeners / target health | ui | covered | `console/e2e/services-detail.spec.ts` · [#241](https://github.com/kgz/stackwrangler/issues/241) |
| ELBv2 TLS listener presents its ACM certificate | happy | covered | `./smokes/networking/elbv2-smoke.sh` · [#242](https://github.com/kgz/awsl/issues/242) |
| ELBv2 ModifyListener reloads default ACM keypair; Add first-default only | happy | covered | `./smokes/networking/elbv2-smoke.sh` · [#594](https://github.com/kgz/awsl/issues/594) |
| ELBv2 RemoveListenerCertificates secondary no-flip; clear-default → LocalEmu PEM | happy | covered | `./smokes/networking/elbv2-smoke.sh` · [#628](https://github.com/kgz/awsl/issues/628) |
| ELBv2 HTTPS ALB ModifyListener / Add first-default ACM reload | happy | covered | `./smokes/networking/elbv2-smoke.sh` · [#629](https://github.com/kgz/awsl/issues/629) |
| ACM request DNS-validated cert → PendingValidation + DomainValidationOptions CNAME | happy | covered | `./smokes/security/acm-smoke.sh` · [acm.md](acm.md) · [#339](https://github.com/kgz/stackwrangler/issues/339) |
| ACM DNS validation via `stackwrangler:acm-hosted-zone-id` → R53 CNAME + Issued | happy | covered | `./smokes/security/acm-smoke.sh` · [#339](https://github.com/kgz/stackwrangler/issues/339) |
| ACM import-certificate | happy | covered | `./smokes/security/acm-smoke.sh` |
| ACM ARN on API GW custom domain | happy | covered | `./smokes/security/acm-smoke.sh` |
| ACM ARN stored on ALB HTTPS listener | happy | covered | `./smokes/security/acm-smoke.sh` |
| **ACM deny-user RequestCertificate → AccessDenied** | sad/authz | covered | `./smokes/security/acm-smoke.sh` |
| ACM console list + detail | ui | covered | `console/e2e/acm-certificates.spec.ts` · [#333](https://github.com/kgz/stackwrangler/issues/333) |
| ELBv2 HTTP health check treats 500 as unhealthy | sad/other | covered | `./smokes/networking/elbv2-smoke.sh` |
| WAFv2 CFN WebACL + associate API GW stage; get/list association | happy | covered | `./smokes/networking/waf-smoke.sh` · [waf.md](waf.md) |
| Network Firewall create rule group + firewall policy; describe/list | happy | covered | `./smokes/networking/network-firewall-fms-smoke.sh` · [network-firewall.md](network-firewall.md) |
| Firewall Manager put/get/list policy stub | happy | covered | `./smokes/networking/network-firewall-fms-smoke.sh` · [network-firewall.md](network-firewall.md) |
| Firewall Manager console security policies list + detail | ui | covered | `console/e2e/fms-policies.spec.ts` · [network-firewall.md](network-firewall.md) · [#439](https://github.com/kgz/stackwrangler/issues/439) |
| Network Firewall packet filtering (`EvaluatePacket` pass/drop + Suricata) | happy | covered | `./smokes/networking/network-firewall-packet-smoke.sh` · [#441](https://github.com/kgz/stackwrangler/issues/441) · [network-firewall.md](network-firewall.md) |
| Firewall Manager org policy enforcement (SECURITY_GROUPS_COMMON → member SG) | happy | covered | `./smokes/networking/fms-org-enforcement-smoke.sh` · [network-firewall.md](network-firewall.md) · [#442](https://github.com/kgz/stackwrangler/issues/442) |
| **WAFv2 deny-user CreateWebACL → AccessDenied** | sad/authz | covered | `./smokes/networking/waf-authz-smoke.sh` |
| **Network Firewall deny-user CreateRuleGroup → AccessDenied** | sad/authz | covered | `./smokes/networking/network-firewall-fms-authz-smoke.sh` · [#440](https://github.com/kgz/stackwrangler/issues/440) |
| **Firewall Manager deny-user PutPolicy → AccessDenied** | sad/authz | covered | `./smokes/networking/network-firewall-fms-authz-smoke.sh` · [#440](https://github.com/kgz/stackwrangler/issues/440) |
| WAFv2 console Web ACLs list + detail | ui | covered | `console/e2e/wafv2-web-acls.spec.ts` · [#324](https://github.com/kgz/stackwrangler/issues/324) |
| WAFv2 rule evaluation blocks/allows HTTP | happy | covered | `./smokes/networking/waf-rule-eval-smoke.sh` · [#326](https://github.com/kgz/awsl/issues/326) · [waf.md](waf.md) |
| CFN `AWS::WAFv2::WebACL` / Association deploy (create/update/delete) | happy | covered | `./smokes/networking/waf-smoke.sh` · [#325](https://github.com/kgz/stackwrangler/issues/325) · [waf.md](waf.md) |
| CFN/CDK/SAM deploy S3+Lambda write | happy | covered | `./smokes/iac/cfn-smoke.sh`, `./smokes/iac/cdk-smoke.sh`, `./smokes/iac/sam-smoke.sh` |
| CFN create as deploy role with only `cloudformation:*` → resource `AccessDenied` in stack events | sad/authz | covered | `./smokes/iac/cfn-caller-iam-smoke.sh` · [#524](https://github.com/kgz/awsl/issues/524) |
| CFN create as deploy role with iam/sqs/logs create perms → `CREATE_COMPLETE` | happy | covered | `./smokes/iac/cfn-caller-iam-smoke.sh` · [#524](https://github.com/kgz/awsl/issues/524) |
| CFN delete as role without `iam:DeleteRole` → `DELETE_FAILED` | sad/authz | covered | `./smokes/iac/cfn-caller-iam-smoke.sh` · [#524](https://github.com/kgz/awsl/issues/524) |
| CFN admin-key create unchanged | happy | covered | `./smokes/iac/cfn-caller-iam-smoke.sh`, `./smokes/iac/cfn-smoke.sh` |
| CFN CreateStack `RoleARN` — resource ops as service role (`iam:PassRole`) | happy | covered | `./smokes/iac/cfn-caller-iam-smoke.sh` · [#524](https://github.com/kgz/awsl/issues/524) |
| CFN admin CreateStack with limited `RoleARN` → resource IAM deny (no internal elevate) | sad/authz | covered | `./smokes/iac/cfn-caller-iam-smoke.sh` · [#524](https://github.com/kgz/awsl/issues/524) |
| CFN `AWS::IAM::Role` (Path + PermissionsBoundary) as path-scoped deploy role → `iam:GetRole` AccessDenied on pathless `role/<name>` + new-stack `DELETE_FAILED` | sad/authz | covered | `./smokes/iac/cfn-path-scoped-role-smoke.sh` · [#679](https://github.com/kgz/stackwrangler/issues/679) |
| CFN same deploy role after pathless `GetRole`/`DeleteRolePolicy`/… grant → `CREATE_COMPLETE` | happy | covered | `./smokes/iac/cfn-path-scoped-role-smoke.sh` · [#679](https://github.com/kgz/stackwrangler/issues/679) |
| Serverless v3 deploy → `/public/health` → redeploy → remove | happy | covered | `./smokes/iac/serverless-v3-smoke.sh` · [serverless-stackwrangler.md](serverless-stackwrangler.md) |
| Serverless v3 `${ssm:…}` + RestApi OpenAPI `Body` resource | happy | covered | `./smokes/iac/serverless-v3-smoke.sh` |
| Serverless v3 deploy with missing `${ssm:…}` param fails (no Service deployed) | sad/other | covered | `./smokes/iac/serverless-v3-sad-smoke.sh` · [#330](https://github.com/kgz/awsl/issues/330) |
| Serverless v3 `stackwrangler sls3`: deploy → `/public/health` → remove with only `AWS_ENDPOINT_URL` (no `serverless-localstack`, no `serverless.yml` edit) as the assumed deploy role | happy | covered | `./smokes/iac/serverless-v3-endpoint-override-smoke.sh` · [serverless-stackwrangler.md](serverless-stackwrangler.md) · [#344](https://github.com/kgz/stackwrangler/issues/344) |
| Serverless v3 `sls3` with the unmodified fixture (`serverless-localstack` `host`/`edgePort`) | happy | covered | `./smokes/iac/serverless-v3-endpoint-override-smoke.sh` · [#344](https://github.com/kgz/stackwrangler/issues/344) |
| Serverless v3 `sls3` unreachable endpoint exits before Serverless starts (no real-AWS fallback) | sad/other | covered | `./smokes/iac/serverless-v3-endpoint-override-smoke.sh` · [#344](https://github.com/kgz/stackwrangler/issues/344) |
| Serverless v3 `serverless-domain-manager`: `deploy` creates custom domain + base-path mapping; `Host` + base path → 200; `remove` drops mapping + domain (as an assumed deploy role) | happy | covered | `./smokes/iac/serverless-v3-domain-manager-smoke.sh` · [serverless-stackwrangler.md](serverless-stackwrangler.md#serverless-domain-manager-v3) · [#329](https://github.com/kgz/awsl/issues/329) |
| Serverless v3 `serverless-domain-manager` sad: no ACM certificate → deploy fails with the plugin's missing-certificate error and no domain; unmapped base path / unknown host → 403 | sad/other | covered | `./smokes/iac/serverless-v3-domain-manager-smoke.sh` · [#329](https://github.com/kgz/awsl/issues/329) |
| Serverless v4 topic+consumer deploy (≥2 MiB zip / Expect: 100-continue) → SNS publish → SQS ESM Lambda → redeploy → remove; `.serverless/` owned by invoking user | happy | covered | `./smokes/iac/serverless-v4-smoke.sh` · [serverless-stackwrangler.md](serverless-stackwrangler.md) · [#467](https://github.com/kgz/awsl/issues/467) · [#469](https://github.com/kgz/awsl/issues/469) |
| Serverless v4 `${ssm:…}` + cross-stack `Fn::ImportValue` SNS→SQS | happy | covered | `./smokes/iac/serverless-v4-smoke.sh` |
| Serverless v4 sad: missing auth; host aws without `AWS_ENDPOINT_URL` refuses real AWS; TLS-down; missing `Fn::ImportValue` deploy fails; SNS filter-drop absent from S3 | sad/other | covered | `./smokes/iac/serverless-v4-smoke.sh` · [#460](https://github.com/kgz/awsl/issues/460) |
| Serverless v4 yarn workspace: `--cwd packages/service` mounts workspace root, sibling import bundles | happy | covered | `./smokes/iac/serverless-v4-workspace-smoke.sh` · [#468](https://github.com/kgz/awsl/issues/468) |
| Serverless v4 `--role-arn` / `--use-session-env` deploy as live principal (not admin keys) | happy | covered | `./smokes/iac/serverless-v4-role-arn-smoke.sh` · [serverless-stackwrangler.md](serverless-stackwrangler.md) · [#522](https://github.com/kgz/awsl/issues/522) |
| Serverless v4 sad: deploy role missing `logs:DescribeLogGroups` on `*` → AccessDenied as that principal | sad/authz | covered | `./smokes/iac/serverless-v4-role-arn-smoke.sh` · [#522](https://github.com/kgz/awsl/issues/522) |
| CFN resource providers evaluate caller IAM (`logs:DescribeLogGroups` scoped to a log-group ARN → LogGroup deny in stack events) | sad/authz | covered | `./smokes/iac/cfn-caller-iam-smoke.sh` · [#524](https://github.com/kgz/awsl/issues/524) (from #522) |
| aws-redirect DNS: AWS suffixes (A + dualstack AAAA) resolve only to the proxy — no public A/AAAA | happy | covered | `./smokes/iac/serverless-v4-smoke.sh` · [serverless-awsbox.md](serverless-awsbox.md) · [#464](https://github.com/kgz/awsl/issues/464) |
| aws-redirect TLS edge down → connection error (not real AWS auth) | sad/other | covered | `./smokes/iac/serverless-v4-smoke.sh` · [serverless-awsbox.md](serverless-awsbox.md) · [#464](https://github.com/kgz/awsl/issues/464) |
| `sls` / `ensure_aws_redirect` does not recreate LocalEmu (user compose override `PERSISTENCE` / volume kept) | happy | covered | `./smokes/iac/sls-aws-redirect-no-deps-smoke.sh` · [serverless-stackwrangler.md](serverless-stackwrangler.md) · [#714](https://github.com/kgz/awsl/issues/714) |
| `ensure_aws_redirect` fails clearly when localstack is not running (does not start it) | sad/other | covered | `./smokes/iac/sls-aws-redirect-no-deps-smoke.sh` · [#714](https://github.com/kgz/awsl/issues/714) |
| Serverless v3 http-event REQUEST authorizer | happy | missing | [#328](https://github.com/kgz/awsl/issues/328) |
| CFN failed create → `ROLLBACK_COMPLETE`, created resources removed, delete + recreate | sad/other | covered | `./smokes/iac/cfn-lifecycle-smoke.sh` |
| CFN delete-stack removes resources; `DeletionPolicy: Retain` kept | happy | covered | `./smokes/iac/cfn-lifecycle-smoke.sh` |
| CFN failed update → `UPDATE_ROLLBACK_COMPLETE` (not `UPDATE_COMPLETE`) | sad/other | covered | `./smokes/iac/cfn-lifecycle-smoke.sh` |
| CFN part-created stack delete skips never-created GetAtt deps → `DELETE_COMPLETE`, redeploy | sad/other | covered | `./smokes/iac/cfn-lifecycle-smoke.sh` (#470) |
| CFN missing `Fn::ImportValue` (Sub map + direct property) → `No export named … found` | sad/other | covered | `./smokes/iac/cfn-importvalue-smoke.sh` · [#652](https://github.com/kgz/awsl/issues/652) |
| CFN failed update reverts in-place resource changes | sad/other | missing | [#228](https://github.com/kgz/awsl/issues/228) |
| CFN `DeletionPolicy: Snapshot` | sad/other | missing | [#228](https://github.com/kgz/awsl/issues/228) |
| Real AWS CFN S3+Lambda (same template) | happy | covered | `./smokes/parity/aws-parity-cfn-s3-lambda.sh` · [aws-parity-cfn.md](aws-parity-cfn.md) |
| Real AWS CFN empty Lambda role → AccessDenied | sad/authz | covered | `./smokes/parity/aws-parity-cfn-authz.sh` |
| Real AWS CFN path-scoped role GetRole deny + pathless grant | happy+sad | covered | `./smokes/parity/aws-parity-cfn-path-scoped-role.sh` (~$0; `free-ci` / `legacy-cfn-path-scoped-role`) · [aws-parity-batch-2026-11-11.md](aws-parity-batch-2026-11-11.md) · [#679](https://github.com/kgz/stackwrangler/issues/679) |
| Real AWS SG prefix-list rule Description round-trip | happy | covered | `./smokes/parity/aws-parity-sg-prefixlist-description.sh` (~$0; `free-ci` / `legacy-sg-prefixlist-description`) · [aws-parity-batch-2026-11-11.md](aws-parity-batch-2026-11-11.md) · [#682](https://github.com/kgz/stackwrangler/issues/682) |
| Real AWS HF cheap: DDB GSI/condition, schedule→Lambda, REST Deny 403, API key/usage plan, S3 GW VPCE | happy+sad | covered | `./smokes/parity/aws-parity-hf-cheap.sh` (~$0–cents; `low` suite — not free-ci) · [aws-parity-hf-cheap.md](aws-parity-hf-cheap.md) |
| Real AWS Trust (v0.0.3) | happy+sad | covered | `./smokes/parity/aws-parity-trust-v003.sh` (KMS 7d residual) |
| Real AWS v0.0.8: awsvpc same-port + ALB SG member | happy | covered | `./smokes/parity/aws-parity-v008.sh --target both --approve-cost` (~$0.02–0.05) · [aws-parity-v008.md](aws-parity-v008.md) |
| Real AWS HF skipped: WAF, R53 zone, ACM without DNS, Transfer, CodeDeploy target stack, Batch/ASG compute | — | n/a | skipped for cost in the cheap HF real-AWS run; local coverage is the per-service rows · [aws-parity-hf-cheap.md](aws-parity-hf-cheap.md) skipped gaps |
| Prowler aws scan (isolated, scoped unused-services) | happy | covered | `./smokes/security/prowler-smoke.sh` · [prowler.md](prowler.md) |
| Prowler failing-API count ≤ baseline (ratchet) | sad/other | covered | `./smokes/security/prowler-smoke.sh` |
| S3 Control GetPublicAccessBlock / ListAccessPoints (account) | happy | covered | `./smokes/security/prowler-smoke.sh` spot-check |
| SQS send/receive/delete | happy | covered | `./smokes/messaging/sqs-smoke.sh` |
| SQS console queues create/detail/send/delete | happy | covered | `console/e2e/sqs-queues.spec.ts` · #548 |
| SQS console send/receive/delete message + purge | happy | covered | `console/e2e/sqs-queues.spec.ts` · #627 |
| SQS MessageRetentionPeriod > 14d → InvalidAttributeValue | sad/other | covered | `./smokes/messaging/sqs-smoke.sh` |
| **SQS deny-user SendMessage → AccessDenied** | sad/authz | covered | `./smokes/messaging/sqs-authz-smoke.sh` |
| Lambda SendMessage using CreateQueue / !Ref QueueUrl (`sqs.<region>.localhost`) | happy | covered | `./smokes/lambda/sqs-lambda-queueurl-smoke.sh` · [lambda-vpc.md](lambda-vpc.md) · [#459](https://github.com/kgz/awsl/issues/459) |
| ECS SendMessage using CreateQueue QueueUrl (`sqs.<region>.localhost`, bridge task) | happy | covered | `./smokes/compute/ecs-sqs-queueurl-smoke.sh` · [lambda-vpc.md](lambda-vpc.md) · [#463](https://github.com/kgz/awsl/issues/463) |
| SQS → Lambda event source mapping invokes Lambda, message deleted | happy | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| SQS redrive (maxReceiveCount 2) to DLQ on Lambda failure | happy | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| Lambda role without SQS read perms → CreateEventSourceMapping refused | sad/authz | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| SQS VisibilityTimeout < function timeout → CreateEventSourceMapping refused | sad/other | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| SQS VisibilityTimeout < function timeout → UpdateEventSourceMapping refused | sad/other | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| ESM MaximumConcurrency < 2 → CreateEventSourceMapping refused | sad/other | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| ESM MaximumConcurrency < 2 → UpdateEventSourceMapping refused | sad/other | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| Lambda role loses SQS poll perms after ESM create → polling stops / LastProcessingResult or State | sad/authz | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| Lambda role re-granted SQS poll perms → ESM resumes, message consumed, LastProcessingResult cleared | happy | covered | `./smokes/lambda/sqs-lambda-dlq-smoke.sh` |
| SQS → Lambda ReportBatchItemFailures: 1 of 3 fails → 2 deleted, 1 redelivered → DLQ | happy | covered | `./smokes/lambda/sqs-lambda-batch-failures-smoke.sh` |
| SQS → Lambda empty batchItemFailures deletes whole batch | happy | covered | `./smokes/lambda/sqs-lambda-batch-failures-smoke.sh` |
| SQS → Lambda unknown itemIdentifier fails whole batch → DLQ | sad/other | covered | `./smokes/lambda/sqs-lambda-batch-failures-smoke.sh` |
| SQS → Lambda without ReportBatchItemFailures ignores response body | sad/other | covered | `./smokes/lambda/sqs-lambda-batch-failures-smoke.sh` |
| SQS → Lambda ESM disable stops polling; re-enable drains backlog; retention expiry drops | happy | covered | `./smokes/lambda/sqs-lambda-esm-enable-smoke.sh` |
| LocalEmu SQS ESM `PERSISTENCE=1` recreate: orphan mapping deletable / re-creatable | happy | covered | `./smokes/lambda/sqs-esm-persist-recreate-smoke.sh` · [#717](https://github.com/kgz/stackwrangler/issues/717) |
| SQS ESM survives a restore where its function is `Failed` (code body empty) | sad/other | covered | `./smokes/lambda/sqs-esm-persist-failed-fn-smoke.sh` · [#836](https://github.com/kgz/stackwrangler/issues/836) |
| Kept workerless ESM: `get-event-source-mapping` returns it; `update-event-source-mapping` BatchSize sticks; poller resumes after `UpdateFunctionCode` | happy | covered | `./smokes/lambda/sqs-esm-persist-failed-fn-smoke.sh` · [#842](https://github.com/kgz/stackwrangler/issues/842) |
| Kept ESM starts polling after `UpdateFunctionCode` makes the function `Active`; mapping survives a clean restart | happy | covered | `./smokes/lambda/sqs-esm-persist-failed-fn-smoke.sh` |
| SQS → Lambda ESM keeps delivering past STS session expiry (short `AWSBOX_STS_ASSUME_ROLE_DURATION`) | happy | covered | `./smokes/lambda/sqs-lambda-esm-cred-refresh-smoke.sh` |
| SQS → Lambda ESM role deleted after create → `LastProcessingResult` PROBLEM (not stuck `None`) | sad/other | covered | `./smokes/lambda/sqs-lambda-esm-cred-refresh-smoke.sh` |
| Kinesis / DynamoDB stream → Lambda ESM keeps delivering past STS session expiry | happy | covered | `./smokes/lambda/stream-lambda-esm-cred-refresh-smoke.sh` · [#477](https://github.com/kgz/awsl/issues/477) |
| Lambda `PutFunctionConcurrency` reserved=1 → second concurrent sync invoke `TooManyRequestsException` (429) | sad/other | covered | `./smokes/lambda/lambda-reserved-concurrency-smoke.sh` |
| Lambda reserved concurrency 0 → every sync invoke throttled (429) | sad/other | covered | `./smokes/lambda/lambda-reserved-concurrency-smoke.sh` |
| SQS ESM in-flight ≤ reserved concurrency; throttled msgs return to queue (not DLQ before maxReceiveCount) | happy | covered | `./smokes/lambda/lambda-reserved-concurrency-smoke.sh` |
| ESM `ScalingConfig.MaximumConcurrency` vs reserved concurrency (lower wins) | sad/other | covered | `./smokes/lambda/lambda-reserved-concurrency-smoke.sh` |
| ESM `ScalingConfig.MaximumConcurrency` alone (reserved unset) → in-flight ≤ MaximumConcurrency | happy | covered | `./smokes/lambda/lambda-reserved-concurrency-smoke.sh` |
| SQS FIFO ESM + MaximumConcurrency: in-group order + cross-group concurrency ≤ MC | happy | covered | `./smokes/lambda/sqs-lambda-fifo-esm-mc-smoke.sh` |
| SNS console Topics list/create/detail/delete/subscribe | ui | covered | `console/e2e/sns-topics.spec.ts` · #172 / #546 / #622 |
| SNS create/publish | happy | covered | `./smokes/messaging/sns-smoke.sh` |
| SNS deny Publish | sad/authz | covered | `./smokes/messaging/sns-authz-smoke.sh` |
| SNS Subscribe `sns:Protocol` / `sns:Endpoint` allow intake sqs; deny other-queue / https | happy + sad/authz | covered | `./smokes/messaging/sns-subscribe-conditions-smoke.sh` · [iam-request-condition-keys.md](iam-request-condition-keys.md) |
| SNS MaximumMessageSize CreateTopic/Set; default >256 KiB reject; 300 KiB–1 MiB publish + SQS raw | happy/sad | covered | `./smokes/messaging/sns-max-message-size-smoke.sh` |
| SNS large-topic (>256 KiB) subscribe: http/email/sms/application → InvalidParameter; sqs/lambda/firehose ok; Set refused with http sub | sad/happy | covered | `./smokes/messaging/sns-max-message-size-smoke.sh` |
| SNS → SQS fan-out (envelope, raw delivery, filter policy) | happy | covered | `./smokes/messaging/sns-sqs-fanout-smoke.sh` |
| SNS FilterPolicy limits (empty/`>5` keys/`>150` combinations; both scopes; 150-value happy) | happy+sad | covered | `./smokes/messaging/sns-filter-policy-limits-smoke.sh` |
| SNS → SQS queue policy not allowing topic / missing policy → not delivered; unsubscribe stops delivery | sad/authz | covered | `./smokes/messaging/sns-sqs-fanout-smoke.sh` |
| SNS → SQS with `KmsMasterKeyId=alias/aws/sqs` → not delivered | sad | covered | `./smokes/messaging/sns-sqs-fanout-smoke.sh` |
| SNS → SQS queue CMK without `sns.amazonaws.com` `kms:GenerateDataKey` + `kms:Decrypt` → not delivered | sad/authz | covered | `./smokes/messaging/sns-sqs-fanout-smoke.sh` |
| SNS → SQS queue CMK whose key policy Allows `sns.amazonaws.com` those actions → delivered | happy | covered | `./smokes/messaging/sns-sqs-fanout-smoke.sh` |
| EventBridge put-events + rule | happy | covered | `./smokes/messaging/events-smoke.sh` |
| EventBridge Scheduler create-schedule-group + one-off `at(...)` → SQS | happy | covered | `./smokes/messaging/scheduler-smoke.sh` · [#662](https://github.com/kgz/awsl/issues/662) |
| EventBridge deny PutEvents | sad/authz | covered | `./smokes/messaging/events-authz-smoke.sh` |
| Scheduler scoped `schedule-group/<name>` + `schedule/<group>/*` create/get/delete | happy | covered | `./smokes/security/scheduler-iam-arns-smoke.sh` · [#663](https://github.com/kgz/stackwrangler/issues/663) |
| Scheduler CreateScheduleGroup on other group → AccessDenied cites `schedule-group/<name>` | sad/authz | covered | `./smokes/security/scheduler-iam-arns-smoke.sh` |
| EventBridge `rate(1 minute)` rule invokes Lambda target (CFN `Events::Rule`) | happy | covered | `./smokes/messaging/events-schedule-smoke.sh` |
| EventBridge `disable-rule` stops scheduled invocations | happy | covered | `./smokes/messaging/events-schedule-smoke.sh` |
| EventBridge rule → Lambda without `lambda:InvokeFunction` (`events.amazonaws.com`) → no invocation | sad/authz | covered | `./smokes/messaging/events-schedule-smoke.sh` |
| EventBridge `cron(* * * * ? *)` rule invokes Lambda target | happy | covered | `./smokes/messaging/events-schedule-smoke.sh` |
| EventBridge non-wildcard `cron(M H D MON ? YEAR)` and `cron(M H ? * <AWS weekday> *)` fire in their own minute, never early ([#317](https://github.com/kgz/awsl/issues/317)) | happy | covered | `./smokes/messaging/events-schedule-cadence-smoke.sh` |
| EventBridge `cron()` with a different weekday (AWS 1-7 = SUN-SAT) → no invocation | sad/authz | covered | `./smokes/messaging/events-schedule-cadence-smoke.sh` |
| EventBridge `rate(2 minutes)` fires ~120s apart | happy | covered | `./smokes/messaging/events-schedule-cadence-smoke.sh` |
| EventBridge rule created `State=DISABLED` stays quiet, fires after `enable-rule` | happy | covered | `./smokes/messaging/events-schedule-cadence-smoke.sh` |
| EventBridge console Rules list | happy | covered | console e2e `eventbridge-rules.spec.ts` · create/detail [#552](https://github.com/kgz/awsl/issues/552) · delete/edit/targets [#630](https://github.com/kgz/awsl/issues/630) |
| EventBridge console Event buses list | happy | covered | console e2e `eventbridge-rules.spec.ts` (buses path) · create bus [#552](https://github.com/kgz/awsl/issues/552) |
| EventBridge console delete / edit / put-targets | happy | covered | console e2e `eventbridge-rules.spec.ts` ([#630](https://github.com/kgz/awsl/issues/630)) |
| DynamoDB put/get | happy | covered | `./smokes/data/dynamodb-smoke.sh` |
| DynamoDB console tables list | ui | covered | `console/e2e/dynamodb-tables.spec.ts` |
| DynamoDB deny PutItem | sad/authz | covered | `./smokes/data/dynamodb-authz-smoke.sh` |
| DynamoDB table resource policy Deny (no `aws:SourceVpce`) → AccessDeniedException with resource-based deny | sad/authz | covered | `./smokes/data/dynamodb-resource-policy-smoke.sh` |
| DynamoDB resource policy `NotAction` admin ops still allowed | happy | covered | `./smokes/data/dynamodb-resource-policy-smoke.sh` |
| DynamoDB resource policy `aws:PrincipalArn` exception in same `StringNotEquals` block | sad/authz | covered | `./smokes/data/dynamodb-resource-policy-smoke.sh` |
| DynamoDB gateway VPCE A allows / B denies via `aws:SourceVpce` (two RTs) | sad/authz | covered | `./smokes/data/dynamodb-resource-policy-smoke.sh` |
| DynamoDB `aws:SourceVpce` list `[A,B]` allows both Lambdas | happy | covered | `./smokes/data/dynamodb-resource-policy-smoke.sh` |
| DynamoDB table with GSI + TTL deployed via CloudFormation (serverless slice) | happy | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB GSI query, table query, scan with filter | happy | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB UpdateItem expression (`SET`, `if_not_exists`, `REMOVE`) | happy | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB TransactWriteItems commit | happy | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB TTL expiry removes item from table and GSI | happy | covered | `./smokes/data/dynamodb-depth-smoke.sh` (sweep via `DELETE /_aws/dynamodb/expired`, LocalEmu-only) |
| DynamoDB duplicate conditional put / failed update condition → `ConditionalCheckFailedException` | sad/other | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB cancelled transaction → `TransactionCanceledException`, no partial write | sad/other | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB Allow on index ARN only / table ARN only / Deny on index ARN | sad/authz | covered | `./smokes/data/dynamodb-depth-smoke.sh` |
| DynamoDB `aws:ResourceTag` on index ARN | sad/authz | covered | `./smokes/data/dynamodb-depth-smoke.sh` · [#307](https://github.com/kgz/awsl/issues/307) |
| DynamoDB Batch*/Transact* under table-scoped policy | sad/authz | covered | `./smokes/data/dynamodb-depth-smoke.sh` · [#306](https://github.com/kgz/awsl/issues/306) |
| Step Functions Pass execution | happy | covered | `./smokes/messaging/sfn-smoke.sh` |
| Step Functions deny StartExecution | sad/authz | covered | `./smokes/messaging/sfn-authz-smoke.sh` |
| Step Functions console state machines list | happy | covered | console e2e `sfn-state-machines.spec.ts` |
| Step Functions console create + detail | happy | covered | console e2e `sfn-state-machines.spec.ts` (Pass/Standard create · definition/executions tabs) · [#533](https://github.com/kgz/awsl/issues/533) |
| Step Functions console Start execution | happy | covered | console e2e `sfn-state-machines.spec.ts` (modal + invalid JSON) · [#610](https://github.com/kgz/awsl/issues/610) |
| Secrets create/get | happy | covered | `./smokes/security/secrets-smoke.sh` |
| Secrets deny GetSecretValue | sad/authz | covered | `./smokes/security/secrets-authz-smoke.sh` |
| Secret resource policy explicit deny beats Lambda-role IAM Allow (`GetSecretValue`, `DescribeSecret`) | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| KMS encrypt/decrypt | happy | covered | `./smokes/security/kms-smoke.sh` |
| KMS deny Decrypt | sad/authz | covered | `./smokes/security/kms-authz-smoke.sh` |
| KMS console Customer managed keys list | ui | covered | `console/e2e/kms-keys.spec.ts` |
| API Gateway HTTP APIs list + detail (routes / integrations / stages / invoke) | ui | covered | `console/e2e/apigateway-http-apis.spec.ts` (#354) |
| API Gateway REST APIs list + detail | ui | covered | `console/e2e/apigateway-rest-apis.spec.ts` |
| API Gateway REST create + deploy + resource/method | ui | covered | `console/e2e/apigateway-rest-apis.spec.ts` (#543 create path) |
| API Gateway REST method integration picker (MOCK / Lambda / HTTP_PROXY + edit) | ui | covered | `console/e2e/apigateway-rest-apis.spec.ts` (#616) |
| KMS key policy delegates to IAM and role Encrypt/Decrypt/GenerateDataKey succeeds | happy | covered | `./smokes/security/resource-policy-smoke.sh` |
| KMS key policy without IAM delegation denies a role IAM allows | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| KMS key policy explicit deny Encrypt | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| S3 bucket policy explicit deny GetObject/ListBucket | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| Secrets Manager CMK GetSecretValue follows key policy | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| Secrets Manager CreateSecret/PutSecretValue with a CMK follows key policy | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| SSM SecureString GetParameter/PutParameter follows CMK key policy | sad/authz | covered | `./smokes/security/resource-policy-smoke.sh` |
| Cross-account resource policy (identity and resource must both allow) | sad/authz | covered | `./smokes/security/resource-policy-cross-account-smoke.sh` |
| Kinesis console Data streams list / create / detail / delete | happy | covered | console e2e `kinesis-streams.spec.ts` (#178 list · #539 create/detail/delete) |
| Kinesis console put / retention / encryption / tags | happy | covered | console e2e `kinesis-streams.spec.ts` (#615) |
| Kinesis put/get | happy | covered | `./smokes/messaging/kinesis-smoke.sh` |
| Kinesis deny PutRecord | sad/authz | covered | `./smokes/messaging/kinesis-authz-smoke.sh` |
| Logs deny PutLogEvents | sad/authz | covered | `./smokes/logs/logs-authz-smoke.sh` |
| API GW deny CreateApi | sad/authz | covered | `./smokes/apigw/apigw-authz-smoke.sh` |
| EC2 deny RunInstances | sad/authz | covered | `./smokes/compute/ec2-authz-smoke.sh` |
| CFN console list/detail tabs | ui | covered | `console/e2e/cfn-stacks.spec.ts` |
| CFN Create stack (paste/upload → poll) | ui | covered | `console/e2e/cfn-create-stack.spec.ts` · [#93](https://github.com/kgz/awsl/issues/93) |
| CFN Update / change sets in console | ui | covered | `console/e2e/cfn-update-changesets.spec.ts` · [#94](https://github.com/kgz/awsl/issues/94) |
| CFN StackSets list (often empty) + nested Parent/Root chrome | ui | covered | `console/e2e/cfn-stacksets.spec.ts` · [cfn-stacksets-nested.md](cfn-stacksets-nested.md) · [#95](https://github.com/kgz/awsl/issues/95) |
| CFN drift detection + stack notification SNS chrome (drift status, disabled Detect drift / View drift results / Add ARNs, create notification ARN field) | ui | covered | `console/e2e/cfn-drift-notifications.spec.ts` · [#564](https://github.com/kgz/stackwrangler/issues/564) (from [#147](https://github.com/kgz/awsl/issues/147)) |
| Built-service list chrome matches OD mocks, disabled controls explained | ui | covered | `console/e2e/services-chrome.spec.ts` |
| Architecture map layers + click detail (OD mock) | ui | covered | `design/stackwrangler-console/screens/architecture-map.html` · [#389](https://github.com/kgz/stackwrangler/issues/389) |
| Architecture map Prowler/IAM alert fixture attach | happy | covered | `bin/architecture-map-alerts-smoke.sh` → `console/scripts/architecture-map-alerts-check.ts` (`attachNodeAlerts` / `summarizeAlerts`) · [#389](https://github.com/kgz/stackwrangler/issues/389) |
| Architecture map optional ECS service / TG / subnet nodes | happy | covered | `bin/architecture-map-ecs-tg-subnet-smoke.sh` + layout matrix denser platform · [architecture-map-org.md](architecture-map-org.md) · [#914](https://github.com/kgz/stackwrangler/issues/914) |
| Architecture map ELK layout matrix (platform / classic / org) | happy | covered | `bin/architecture-map-layout-matrix.sh` · [architecture-map-org.md](architecture-map-org.md#testing-approach) · [#912](https://github.com/kgz/stackwrangler/issues/912) |
| Architecture map ortho clearance (no pass-through) | happy | covered | `bin/architecture-map-ortho-smoke.sh` · [#950](https://github.com/kgz/stackwrangler/issues/950) |
| Architecture map ribbon fan (one exit/entry per kind; no side clash; attach/traffic) | happy | covered | `bin/architecture-map-ortho-smoke.sh` → `architecture-map-fan-check.ts` · [#950](https://github.com/kgz/stackwrangler/issues/950) |
| Architecture map visual contracts (no ladder / overlap / faint border / through-card) | happy | covered | `bin/architecture-map-ortho-smoke.sh` → `architecture-map-visual-contracts-check.ts` · [#950](https://github.com/kgz/stackwrangler/issues/950) |
| Architecture map Allow edges always-on at 80% / full on focus | happy | covered | `bin/architecture-map-allow-edges-smoke.sh` · [architecture-map-org.md](architecture-map-org.md) · [#916](https://github.com/kgz/stackwrangler/issues/916) |
| Architecture map sibling ×N collapse | happy | covered | `bin/architecture-map-collapse-smoke.sh` · layout matrix org stacks · [architecture-map-org.md](architecture-map-org.md) · [#917](https://github.com/kgz/stackwrangler/issues/917) |
| Architecture map one-account platform seed | happy | covered | `bin/architecture-map-seed.sh` · [architecture-map-org.md](architecture-map-org.md) · [#389](https://github.com/kgz/stackwrangler/issues/389) |
| Architecture map server topology snapshot IR dump | happy | covered | `bin/architecture-map-topology-snapshot.sh` · `GET /_awsl/topology` · [#913](https://github.com/kgz/stackwrangler/issues/913) |
| Architecture map topology snapshot ≤250ms p50 / ≤500ms p95 | happy | thin | `bin/architecture-map-topology-budget-smoke.sh` — needs a live LocalEmu (parks green when down), not in CI; also HTTP-checks `GET /_awsl/topology` when a console dev server is up · [#913](https://github.com/kgz/stackwrangler/issues/913) |
| Architecture map `isAccountTopology` guard + `/_awsl/topology` GET/HEAD/405/502 handling (fake Vite server) | happy + sad/other | covered | `bin/architecture-map-topology-guard-smoke.sh` · [#913](https://github.com/kgz/stackwrangler/issues/913) |
| Architecture map draft intent spec — `GET/PUT/DELETE /api/draft/spec` round-trip (empty when off, schema-valid, baseline from topology, guardrails merged) | happy | covered | `bin/architecture-map-draft-spec-smoke.sh` · `docs/schemas/architecture-map-draft-spec.schema.json` · [#932](https://github.com/kgz/stackwrangler/issues/932) |
| Architecture map draft spec rejects invalid JSON (400) / malformed draft (422, state unchanged) / unknown method (405); baseline degrades to `unavailable` when LocalEmu is down | sad/other | covered | `bin/architecture-map-draft-spec-smoke.sh` · [#932](https://github.com/kgz/stackwrangler/issues/932) |
| Architecture map topology load deadline — never-resolving fan-out: `/api/draft/spec` (draft active) → 200 `current_baseline.status: "unavailable"` + timeout `error` within deadline; `/_awsl/topology` → 502 within deadline; `STACKWRANGLER_TOPOLOGY_TIMEOUT_MS` parse (default 10s, bad → default); late result dropped | sad/other | covered | `bin/architecture-map-draft-spec-smoke.sh` · `bin/architecture-map-topology-guard-smoke.sh` · [#977](https://github.com/kgz/stackwrangler/issues/977) |
| Architecture map topology recovers after a deadline without restart — real Vite SSR `loadTopologySnapshot` / `/_awsl/topology` / `/api/draft/spec` vs local `node:net` socket (all-hung + S3-only double hang under short deadline → 502 / `unavailable`, immediate next request → 200 / `ok`; `AbortController` aborts SDK calls + drops queued `emuLimit` work; ≤2 fan-outs alive; `emuCreds` on all fan-out clients incl. `s3.ts`) | happy + sad/other | covered | `bin/architecture-map-topology-guard-smoke.sh` · `bin/architecture-map-draft-spec-smoke.sh` · [#977](https://github.com/kgz/stackwrangler/issues/977) |
| Architecture map browser fallback deadline — uncoded `/_awsl/topology` 502 / 404 + hung `/aws-iam` SDK fan-out (stubbed `window`/`fetch`, real Vite SSR `topology.ts` vs `node:net`) → `TopologyUnreachableError` within `VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS` (twice in a row), next call → `client-fanout` 200 without restart; 404 / fetch throws / non-JSON 502 still fall back; hung `/_awsl/topology` → unreachable within the same deadline (request aborted, zero SDK calls); Query-cancel signal rejects with cancel reason (not timeout), aborts snapshot fetch or active fan-out (in-flight SDK sockets + queued `emuLimit` tasks) once all joiners cancel while a signal-less joiner survives, and the next call starts fresh; Vite defaults `VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS` from `STACKWRANGLER_TOPOLOGY_TIMEOUT_MS` (explicit `VITE_` wins); `502` with `code: "topology_timeout"` → unreachable immediately (server message, zero SDK calls); parse default 10s / bad → default | happy + sad/other | covered | `bin/architecture-map-topology-browser-deadline-smoke.sh` · `bin/architecture-map-topology-guard-smoke.sh` (502 `code`/`timeoutMs` only on deadline) · [#1000](https://github.com/kgz/stackwrangler/issues/1000) |
| Architecture map node-only smokes in CI — every `bin/architecture-map-*-smoke.sh` on PRs touching `console/`, `bin/architecture-map-*`, `testdata/architecture-map/` or `web-build.yml` (budget smoke parks green without LocalEmu) | happy + sad/other | covered | `.github/workflows/web-build.yml` → *console typecheck + build* → *Architecture map smokes* · [#1000](https://github.com/kgz/stackwrangler/issues/1000) |
| Architecture map sidebar node tree (VPC→layer, select sync, filter clear) | happy | covered | `bin/architecture-map-node-tree-smoke.sh` · [#920](https://github.com/kgz/stackwrangler/issues/920) |
| Architecture map Trace Path hop walk (happy + no-route) | happy | covered | `bin/architecture-map-trace-path-smoke.sh` · [architecture-map-org.md](architecture-map-org.md#trace-path--local-reachability-921) · [#921](https://github.com/kgz/stackwrangler/issues/921) |
| Architecture map NLB self-connection (preserve_client_ip) — blocks only a target calling its own NLB; off / different instance / ALB peer / ip target are clean | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` · `testdata/architecture-map/trace-path-hairpin.fixture.json` · `trace-path-nlb-loopback.fixture.json` · [#922](https://github.com/kgz/stackwrangler/issues/922) · [#921](https://github.com/kgz/stackwrangler/issues/921) |
| Architecture map ALB/target SG mismatch — judged on port against LB SG / LB subnet CIDR; `0.0.0.0/0`, SG ref, prefix list, unread rules stay quiet | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` · `testdata/architecture-map/trace-path-sg-crosszone.fixture.json` · `bin/architecture-map-topology-mapping-smoke.sh` · [#923](https://github.com/kgz/stackwrangler/issues/923) |
| Architecture map cross-zone empty AZ — effective cross-zone (ALB on, NLB attr, TG override); unknown AZ / unhealthy-only skip | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` (same fixture) · `bin/architecture-map-topology-mapping-smoke.sh` · [#923](https://github.com/kgz/stackwrangler/issues/923) |
| Architecture map fake-public subnet / no public IP (EC2 only) / blackhole route / unknown route facts | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` · `testdata/architecture-map/trace-path-fake-public-nat.fixture.json` · [#924](https://github.com/kgz/stackwrangler/issues/924) |
| Architecture map private egress: NAT / TGW / ENI / peering / vpce / eigw routes valid; private NAT valid; public NAT needs IGW route + EIP | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` (same fixture) · `bin/architecture-map-topology-mapping-smoke.sh` · [#924](https://github.com/kgz/stackwrangler/issues/924) |
| Architecture map NACL ephemeral-port trap — forward / return-egress / return-ingress hops; partial range stays reachable; allow-all default, same subnet, unread NACLs, failed read stay quiet | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` · `bin/architecture-map-nacl-smoke.sh` · `testdata/architecture-map/trace-path-nacl.fixture.json` · [#925](https://github.com/kgz/stackwrangler/issues/925) |
| Architecture map DescribeNetworkAcls → subnet reach (rule order, protocol numbers, IPv6 skipped) + first-match port-range evaluation | happy | covered | `bin/architecture-map-nacl-smoke.sh` · [#925](https://github.com/kgz/stackwrangler/issues/925) |
| Architecture map VPC endpoint traps — private DNS off / endpoint SG without 443 from the caller / gateway endpoint not on the caller route table; NAT-backed ⇒ medium + reachable hop; IGW route, PrivateLink service, unread endpoints / routes / SG stay quiet | sad/other | covered | `bin/architecture-map-vpce-smoke.sh` · `testdata/architecture-map/trace-path-vpce.fixture.json` · [#926](https://github.com/kgz/stackwrangler/issues/926) |
| Architecture map DescribeVpcEndpoints → VPC reach (type, private DNS, SG ingress, RTB association by field or route, state filter) + Trace Path compute → S3 / SQS service hop | happy | covered | `bin/architecture-map-vpce-smoke.sh` · [#926](https://github.com/kgz/stackwrangler/issues/926) |
| Architecture map Lambda in VPC: no NAT route (none / IGW-only) + no endpoint → badge + Fix copy + `BLOCKED: Lambda in VPC · no NAT route and no VPC endpoint for the service`; NAT / interface / gateway endpoint / TGW route / unread endpoints / non-VPC function stay quiet; unknown use ⇒ medium | sad/other | covered | `bin/architecture-map-lambda-vpc-smoke.sh` · `testdata/architecture-map/trace-path-lambda-vpc.fixture.json` · [#927](https://github.com/kgz/stackwrangler/issues/927) |
| Architecture map Lambda subnet capacity heuristic (/28 ≤ 11 usable IPs, free IPs < distinct subnet + SG combinations, equal stays quiet; roomy /24 quiet; copy says ENIs do not follow concurrency) | sad/other | covered | `bin/architecture-map-lambda-vpc-smoke.sh` (same fixture) · [#927](https://github.com/kgz/stackwrangler/issues/927) |
| Architecture map ListFunctions `VpcConfig` → `reach.lambdaVpc` + subnet free IPs through real `topology.ts` | happy | covered | `bin/architecture-map-lambda-vpc-smoke.sh` · [#927](https://github.com/kgz/stackwrangler/issues/927) |
| Architecture map VPC DNS flags — `enableDnsSupport` off (compute behind it) / `enableDnsHostnames` off (private-DNS endpoint or RDS depends); unread flags, healthy VPC, nothing-depends stay quiet | sad/other | covered | `bin/architecture-map-policy-deny-smoke.sh` · `testdata/architecture-map/trace-path-policy-deny.fixture.json` · [#929](https://github.com/kgz/stackwrangler/issues/929) |
| Architecture map Trace Path compute → S3 / SQS: network-blocked (DNS support off, no path) vs policy-blocked (bucket / queue policy `aws:SourceVpce` / `aws:SourceVpc` Deny, endpoint policy without Allow) on an open path; NAT-routed vs endpoint-routed caller; unread policy / evaluator failure ⇒ not evaluated | sad/other | covered | `bin/architecture-map-policy-deny-smoke.sh` (same fixture; evaluator answers replayed from the LocalEmu IAM evaluator) · [#929](https://github.com/kgz/stackwrangler/issues/929) |
| Architecture map DescribeVpcAttribute / DescribeVpcEndpoints (+ endpoint policy) / bucket + queue policy → VPC / bucket / queue reach, request context for the evaluator | happy | covered | `bin/architecture-map-policy-deny-smoke.sh` · [#929](https://github.com/kgz/stackwrangler/issues/929) |
| Architecture map Describe* → reach mapping (route tables, SG ingress, LB / TG attributes, tags, NAT) through real `topology.ts` | happy | covered | `bin/architecture-map-topology-mapping-smoke.sh` · [#921](https://github.com/kgz/stackwrangler/issues/921)–[#924](https://github.com/kgz/stackwrangler/issues/924) |
| Architecture map Trace Path hop honesty + walk shape (no unchecked SG / route claims; valley-free; duplicate-alert dedupe) | sad/other | covered | `bin/architecture-map-trace-path-smoke.sh` · `testdata/architecture-map/trace-path-walk.fixture.json` · [#921](https://github.com/kgz/stackwrangler/issues/921) |
| Architecture map Trace Path OD mock (incl. NACL ephemeral, VPC endpoint, Lambda in VPC and DNS flags / policy-blocked scenarios) | ui | covered | `design/stackwrangler-console/screens/architecture-map-trace-path.html` · [#921](https://github.com/kgz/stackwrangler/issues/921) · [#925](https://github.com/kgz/stackwrangler/issues/925) · [#926](https://github.com/kgz/stackwrangler/issues/926) · [#927](https://github.com/kgz/stackwrangler/issues/927) · [#929](https://github.com/kgz/stackwrangler/issues/929) |
| Architecture map passive network audits pack (`reachability` badges) | happy | covered | `bin/architecture-map-network-audits-smoke.sh` → `architectureMapNetworkAudits.ts` (≥5 badge types incl. required set; clean topology → 0 alerts; stub check ids absent; Findings only) · [#930](https://github.com/kgz/stackwrangler/issues/930) |
| Transfer / RDS / ECS / VPC / load balancer detail pages (tabs, sections, disabled controls) | ui | covered | `console/e2e/services-detail.spec.ts` |
| ECS Run task / Create service / Stop / awslogs → CloudWatch Logs | ui | covered | `console/e2e/ecs-run-service-logs.spec.ts` · [#545](https://github.com/kgz/stackwrangler/issues/545) |
| Transfer create-server / create-user API | happy | covered | `./smokes/transfer/transfer-smoke.sh` |
| Console create SERVICE_MANAGED user + import SSH key | happy | covered | `console/e2e/transfer-create-user.spec.ts` |
| Org path Terraform example (VPC→Transfer→Lambda→S3→ECS→RDS) | happy | covered | `examples/terraform/org-path/` ([#780](https://github.com/kgz/stackwrangler/issues/780)); E2E smoke [#781](https://github.com/kgz/stackwrangler/issues/781) |
| SFTP SSH-key put → LocalEmu S3 (+ ObjectCreated Lambda) | happy | covered | `./smokes/transfer/transfer-key-smoke.sh` |
| SFTP key put → S3 (short dataplane) | happy | covered | `./smokes/transfer/transfer-dataplane-smoke.sh` |
| Org path E2E: SFTP → Lambda → LocalEmu S3 → ECS → RDS | happy | covered | `./smokes/transfer/org-path-smoke.sh` |
| Org path E2E: ECS task role without s3:GetObject | sad/authz | covered | `./smokes/transfer/org-path-smoke.sh` |
| Org path E2E: object only on Seaweed (:8333) not LocalEmu (:4566) | sad | covered | `./smokes/transfer/org-path-smoke.sh` (#162) |
| `stackwrangler up` while this checkout's beta `atmoz/sftp` container holds the emulator port | sad | covered | `./smokes/transfer/transfer-sftp-port-smoke.sh` |
| `stackwrangler up` while another project or process holds the SFTP host port | sad | covered | `./smokes/transfer/transfer-sftp-port-smoke.sh` |
| **Wrong SSH key rejected (no password fallback)** | sad/authz | covered | `./smokes/transfer/transfer-key-smoke.sh` |
| **Transfer empty role → SFTP put Permission denied; object absent** | sad/authz | covered | `./smokes/transfer/transfer-authz-smoke.sh` |
| Transfer empty role → simulate PutObject deny (control-plane probe) | sad/authz | covered | `./smokes/transfer/transfer-authz-smoke.sh` |
| LOGICAL `HomeDirectoryMappings` → SFTP login refused (N/A) | sad | covered | `./smokes/transfer/transfer-authz-smoke.sh` |
| Custom / API Gateway IdP accepted for IaC; SFTP never calls IdP (N/A) | sad | covered | `./smokes/transfer/transfer-authz-smoke.sh` · [docs/transfer.md](transfer.md) |
| Transfer create/describe/update/delete-connector, test-connection | happy | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| Transfer start-file-transfer: S3 object → remote SFTP (Lambda-created tenant connector) | happy | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| Transfer connector events in CloudWatch Logs | happy | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| **Transfer connector access role without `s3:GetObject`** | sad/authz | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| **Transfer connector access role without secret read / `kms:Decrypt`** | sad/authz | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| **Transfer connector access role trust scoped to another account** | sad/authz | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| **Transfer create-connector without `iam:PassRole`** | sad/authz | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| Transfer connector wrong trusted host key | sad | covered | `./smokes/transfer/transfer-connector-smoke.sh` |
| Transfer connector retrieve / AS2 | happy | missing | [#314](https://github.com/kgz/awsl/issues/314) |
| RDS Postgres SQL round-trip | happy | covered | `./smokes/data/rds-smoke.sh` |
| RDS stable host port (`--port` / tag, reboot keep, conflict; CreateDBCluster unpinned ≠ 3306/5432 + pinned writer) | happy+sad | covered | `./smokes/data/rds-stable-host-port-smoke.sh` · [#705](https://github.com/kgz/stackwrangler/issues/705) |
| RDS pinned `--port` held by a host-only listener (IDE port-forward, other stack): CreateDBInstance / CreateDBCluster → 400 `InvalidParameterValue`, nothing left (moto record; cluster: writer, forwarders, network); smokes pick host-bindable ports via `rds_free_host_port` | sad | covered | `./smokes/data/rds-aurora-mysql-failover-persist-smoke.sh` · `rds-aurora-mysql-persist-recreate-smoke.sh` · `rds-stable-host-port-smoke.sh` · [#1014](https://github.com/kgz/stackwrangler/issues/1014) · [#1016](https://github.com/kgz/stackwrangler/issues/1016) |
| RDS host port survives LocalEmu restart + PERSISTENCE recreate | happy | covered | `./smokes/data/rds-host-port-restart-persist-smoke.sh` · [#705](https://github.com/kgz/stackwrangler/issues/705) |
| **RDS wrong password → auth denied** | sad/authz | covered | `./smokes/data/rds-authz-smoke.sh` |
| RDS IAM DB auth | sad/authz | n/a | out of scope (password connect covered by `rds-authz-smoke.sh`) |
| RDS MySQL instance + managed secret | happy | covered | `./smokes/data/rds-mysql-smoke.sh` |
| RDS delete removes `localemu-rds-<id>-data` (instance + Aurora writer/reader; test + dev) | happy | covered | `./smokes/data/rds-delete-volume-cleanup-smoke.sh` · [dev-mode.md](dev-mode.md) · [#844](https://github.com/kgz/stackwrangler/issues/844) |
| RDS MySQL TLS VERIFY_IDENTITY with `.awsbox/tls/rds-ca.pem` | happy | covered | `./smokes/data/rds-mysql-tls-smoke.sh` · [#765](https://github.com/kgz/stackwrangler/issues/765) |
| RDS MySQL / Aurora MySQL TLS VERIFY_IDENTITY from a container (`host.docker.internal`, container name, `<id>` alias, `<cluster>-writer`) | happy | covered | `./smokes/data/rds-mysql-tls-container-smoke.sh` · [#835](https://github.com/kgz/stackwrangler/issues/835) |
| RDS MySQL TLS VERIFY_IDENTITY by bare container IP rejected (not on cert) | sad | covered | `./smokes/data/rds-mysql-tls-container-smoke.sh` · [#835](https://github.com/kgz/stackwrangler/issues/835) |
| RDS MySQL host port + SQL row after hard PERSISTENCE recreate (`docker rm`) | happy | covered | `./smokes/data/rds-mysql-persist-recreate-smoke.sh` · [#743](https://github.com/kgz/stackwrangler/issues/743) (from #200); Postgres: `rds-host-port-restart-persist-smoke.sh` · [#705](https://github.com/kgz/stackwrangler/issues/705) |
| **RDS MySQL wrong password → access denied** | sad/authz | covered | `./smokes/data/rds-mysql-smoke.sh` |
| Aurora MySQL writer SQL via `rds!` secret | happy | covered | `./smokes/data/rds-mysql-smoke.sh` |
| **Aurora MySQL reader rejects writes** | sad/other | covered | `./smokes/data/rds-mysql-smoke.sh` |
| Aurora MySQL writer+reader SQL + cluster endpoints after hard PERSISTENCE recreate (`docker rm`) | happy | covered | `./smokes/data/rds-aurora-mysql-persist-recreate-smoke.sh` · [#743](https://github.com/kgz/stackwrangler/issues/743) |
| RDS EngineVersion → pinned Docker image (`mysql:8.0.37`, Aurora 3.05.2 → `mysql:8.0.32`) | happy | covered | `./smokes/data/rds-engine-version-smoke.sh` · [rds.md](rds.md) · [#704](https://github.com/kgz/stackwrangler/issues/704) |
| **RDS unknown EngineVersion → InvalidParameterCombination** | sad/other | covered | `./smokes/data/rds-engine-version-smoke.sh` |
| RDS engine map vs `describe-db-engine-versions` testdata | happy | covered | `./bin/check-rds-engine-map.sh` (smokes-ci offline step) |
| **RDS TLS leaf path: lowercased `[a-z0-9-]` id, `.`/`..`/`../x`/symlinked leaves never delete outside `rds-instances/<id>`** | sad/other | covered | `./bin/check-rds-tls-leaf-path.sh` (no stack; smokes-ci offline step) · [#1014](https://github.com/kgz/stackwrangler/issues/1014) |
| RDS parameter group Terraform converge (`Source=user`) | happy | covered | `./smokes/data/rds-parameter-group-smoke.sh` · [#710](https://github.com/kgz/stackwrangler/issues/710) |
| RDS DB / cluster parameter groups → container | happy | covered | `./smokes/data/rds-param-groups-smoke.sh` · [#703](https://github.com/kgz/stackwrangler/issues/703) |
| RDS Create→Describe no multi-minute hang | happy | covered | `./smokes/data/rds-tf-create-describe-smoke.sh` · [#718](https://github.com/kgz/stackwrangler/issues/718) |
| Aurora MySQL failover (former reader writable; IsClusterWriter follows) | happy | covered | `./smokes/data/rds-aurora-mysql-failover-smoke.sh` · [#225](https://github.com/kgz/awsl/issues/225) |
| Aurora MySQL cluster endpoint host:port unchanged by failover; pre-failover endpoint reaches new writer (write) + reader endpoint answers; delete-db-cluster removes the endpoint forwarder + stopped old writer | happy | covered | `./smokes/data/rds-aurora-mysql-failover-smoke.sh` · [#827](https://github.com/kgz/stackwrangler/issues/827) |
| Aurora MySQL failover + PERSISTENCE recreate: IsClusterWriter + cluster endpoint write; demoted writer stays stopped | happy | covered | `./smokes/data/rds-aurora-mysql-failover-persist-smoke.sh` · [#839](https://github.com/kgz/stackwrangler/issues/839) |
| Aurora MySQL multi-reader failover (sibling SELECT new writer rows) | happy | covered | `./smokes/data/rds-aurora-mysql-multi-reader-failover-smoke.sh` · [#820](https://github.com/kgz/stackwrangler/issues/820) |
| Logs create/put/get | happy | covered | `./smokes/logs/logs-smoke.sh` |
| API GW HTTP create/invoke | happy | covered | `./smokes/apigw/apigw-smoke.sh` |
| **Org-path S3 = LocalEmu; profile local sees put; Seaweed does not** | happy + sad | covered | `./smokes/s3/s3-org-path-brain-smoke.sh` · [s3-backends.md](s3-backends.md) |
| `awsl apply` synthetic VPC/subnet/SG ids + CIDRs | happy | covered | `./smokes/account/mirror-smoke.sh` · [mirror.md](mirror.md) |
| `awsl apply` fixture tags (Name, CDK subnet, Tier=private RT) + TF data sources | happy | covered | `./smokes/account/mirror-tags-smoke.sh` · [mirror.md](mirror.md) |
| `awsl mirror --out` inside the repo (not gitignored) | sad/other | covered | `./smokes/account/mirror-smoke.sh` |
| `awsl apply` non-local endpoint | sad/other | covered | `./smokes/account/mirror-smoke.sh` |
| `awsl apply` non-local `STACKWRANGLER_IAM_ENDPOINT` shadowing a local `AWSBOX_IAM_ENDPOINT` (#1020) | sad/other | covered | `./smokes/account/mirror-smoke.sh` |
| `awsl apply` non-local `AWSBOX_IAM_ENDPOINT` fallback (#1020) | sad/other | covered | `./smokes/account/mirror-smoke.sh` |
| Real-account `awsl mirror` read (Describe/List/Get only) | happy | missing | [#220](https://github.com/kgz/awsl/issues/220) |
| Create VPC/subnet/SG with `_custom_id_` + account id in OwnerId/STS/ARNs | happy | covered | `./smokes/account/custom-id-smoke.sh` · [custom-ids.md](custom-ids.md) |
| Create route table, IGW, peering, instance, LB/TG suffix, REST/HTTP API, hosted zone, ECS cluster ARN with `_custom_id_` | happy | covered | `./smokes/account/custom-id-smoke.sh` |
| `_custom_id_` value fails the id format check | sad/other | covered | `./smokes/account/custom-id-smoke.sh` |
| Terraform bootstrap state bucket + DynamoDB lock, then remote-state apply | happy | covered | `AWSBOX_TERRAFORM_BACKEND_SMOKE=1 ./smokes/iac/terraform-backend-smoke.sh` · [terraform-stackwrangler.md](terraform-stackwrangler.md) |
| Terraform second plan no-change with S3 backend on LocalEmu | happy | covered | `AWSBOX_TERRAFORM_BACKEND_SMOKE=1 ./smokes/iac/terraform-backend-smoke.sh` |
| Terraform S3 state object + DynamoDB lock table intact after LocalEmu recreate | happy | covered | `./smokes/iac/terraform-backend-persist-recreate-smoke.sh` · [#742](https://github.com/kgz/stackwrangler/issues/742) |
| Terraform plan no-change after LocalEmu recreate (`PERSISTENCE=1`) | happy | covered | `./smokes/iac/terraform-backend-persist-recreate-smoke.sh` · [terraform-stackwrangler.md](terraform-stackwrangler.md) · [#742](https://github.com/kgz/stackwrangler/issues/742) (from #200) |
| Terraform backend smoke canary: real AWS STS succeeds → abort | sad/other | covered | `AWSBOX_TERRAFORM_BACKEND_SMOKE=1 ./smokes/iac/terraform-backend-smoke.sh` |
| `up` runs `STACKWRANGLER_DEV_APPLY_HOOK` / `.awsbox/dev-apply-hook` after healthy | happy | covered | `./smokes/iac/dev-apply-hook-smoke.sh` · [terraform-stackwrangler.md](terraform-stackwrangler.md) |
| Failing / missing dev apply hook makes apply exit non-zero | sad/other | covered | `./smokes/iac/dev-apply-hook-smoke.sh` |
| Real AWS batch10 messaging/data/crypto | happy+sad | covered | `./smokes/parity/aws-parity-batch10.sh` |
| Dual-target parity suites (catalog) | happy+sad | covered | `./bin/parity list` / `./bin/parity run --tier free --target local` · CI: `.github/workflows/parity-free.yml` (`--suite free-ci --exclude-id core-mode-local --target local`) + `.github/workflows/core-mode.yml` (`--id core-mode-local --target local` · [#1003](https://github.com/kgz/stackwrangler/issues/1003)) · [parity-suites.md](parity-suites.md) (#662–#666 checks + legacy) |
| Curated local smokes on PR / main | happy+sad | covered | `./bin/ci-smokes.sh` · CI: `.github/workflows/smokes-ci.yml` · [e2e.md](e2e.md) · [#807](https://github.com/kgz/stackwrangler/issues/807) |
| Console typecheck + build, docs-site build on PR / main | happy | covered | CI: `.github/workflows/web-build.yml` (`yarn tsc -b && yarn vite build`; `pnpm build`) · checks `console typecheck + build`, `docs-site build` · [e2e.md](e2e.md) · [#957](https://github.com/kgz/stackwrangler/issues/957) |

---

## How to run the suite (local)

```bash
./bin/stackwrangler up --force
./bin/e2e.sh                    # includes IAM deny + S3 parity + playwright subset
./smokes/lambda/lambda-smoke.sh           # happy
./smokes/lambda/lambda-authz-smoke.sh     # sad/authz
./smokes/lambda/lambda-secure-transport-smoke.sh  # https endpoint + DenyNonSSL (#696); PHP/Java CA mounts (#771)
./smokes/lambda/lambda-php-endpoint-ca-smoke.sh   # Lambda PHP Image GetItem via injected https CA (#778)
./smokes/compute/ecs-php-endpoint-ca-smoke.sh     # PHP SDK GetItem via injected https CA (#771)
./smokes/compute/ecs-java-endpoint-ca-smoke.sh    # Java SDK GetItem via PKCS12 truststore (#771)
./smokes/security/multi-account-smoke.sh    # key→account, AssumeRole, hidden bucket
./smokes/security/resource-policy-cross-account-smoke.sh # A role vs B secret/key/bucket policies
./smokes/transfer/transfer-key-smoke.sh
./smokes/transfer/transfer-dataplane-smoke.sh
./smokes/transfer/transfer-connector-smoke.sh
./smokes/data/rds-smoke.sh              # needs psql
./smokes/data/rds-stable-host-port-smoke.sh  # needs psql · #705
./smokes/data/rds-host-port-restart-persist-smoke.sh  # PERSISTENCE=1 restart+recreate · #705
./smokes/data/rds-mysql-smoke.sh        # needs mysql
./smokes/data/rds-delete-volume-cleanup-smoke.sh  # delete removes volumes · #844
./smokes/data/rds-aurora-mysql-failover-smoke.sh  # FailoverDBCluster + stable cluster endpoint · #225 #827
./smokes/data/rds-aurora-mysql-failover-persist-smoke.sh  # failover + PERSISTENCE recreate · #839
./smokes/data/rds-aurora-mysql-multi-reader-failover-smoke.sh  # sibling repoint · #820
./smokes/data/rds-mysql-persist-recreate-smoke.sh  # MySQL SQL after recreate · #743
./smokes/data/rds-aurora-mysql-persist-recreate-smoke.sh  # Aurora writer+reader · #743
./smokes/data/rds-engine-version-smoke.sh  # pinned images + unknown reject
./bin/check-rds-engine-map.sh           # map vs testdata (no stack)
./bin/check-rds-tls-leaf-path.sh       # TLS leaf path confinement (no stack) · #1014
./smokes/data/rds-parameter-group-smoke.sh  # TF converge (#710)
./smokes/data/rds-param-groups-smoke.sh # needs mysql + psql (#703)
./smokes/data/rds-tf-create-describe-smoke.sh  # Create→Describe bound (#718)
# …add others as you touch a surface
```

Wire new paths here **in the same PR** as the smoke. If deferred → Debt ticket + link in the Status column.
