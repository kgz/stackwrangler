# Console docs screenshots

Produced by `./bin/docs-capture.sh` (Playwright project `docs-capture`).  
PNG paths are under `docs/assets/console/` (docs-site serves them via `public/assets` symlink). Keep this registry **outside** `public/` so VitePress does not treat it as a page.

| File | Console URL | Seed / note |
|------|-------------|-------------|
| `home-s3-buckets.png` | `/` | **Seed:** `aws --profile local s3 mb s3://docs-demo-bucket` (capture asserts name) |
| `empty-specialty-buckets.png` | `/directory-buckets` | Empty chrome is honest |
| `lambda-functions.png` | `/lambda` | **Seed:** tiny `docs-demo-fn` zip (capture asserts name) |
| `api-call-log.png` | `/cloudtrail` | **Seed:** workload user with Deny + `s3 ls` → AccessDenied row |
| `cloudformation-stacks.png` | `/cloudformation` | List page; empty OK if honest |
| `cloudformation-stacksets.png` | `/cloudformation/stacksets` | StackSets list; empty OK + honesty [#95](https://github.com/kgz/awsl/issues/95) |
| `ecs-clusters.png` | `/ecs` | **Seed:** `aws --profile local ecs create-cluster --cluster-name docs-demo-cluster` |
| `ec2-instances.png` | `/ec2` | List page · instance detail at `/ec2/instances/:id` |
| `sfn-state-machines.png` | `/stepfunctions` | Optional: seed via `sfn-smoke.sh` / e2e create; empty OK |
| `sfn-start-execution.png` | `/stepfunctions/state-machines/docs-demo-sfn` | **Seed:** Pass SM `docs-demo-sfn` (commands below). Capture opens **Start execution** modal. [#635](https://github.com/kgz/stackwrangler/issues/635) |
| `secrets-list.png` | `/secretsmanager` | Optional: seed via `secrets-smoke.sh` / e2e create; empty OK |
| `kms-keys.png` | `/kms` | Optional: seed via `kms-smoke.sh` / e2e create; empty OK |
| `eventbridge-rules.png` | `/events` | Optional: seed via `events-smoke.sh` / e2e create; empty OK |
| `eventbridge-create-rule.png` | `/events/create` | Create form (#552 / [#632](https://github.com/kgz/awsl/issues/632)); form chrome OK without LocalEmu |
| `eventbridge-create-bus.png` | `/events/buses/create` | Create bus form (#552 / #632); form chrome OK without LocalEmu |
| `eventbridge-rule-detail.png` | `/events/rules/:name?bus=` | **Seed:** `docs-632-rule` (`PutRule` pattern `stackwrangler.docs`) · [#632](https://github.com/kgz/awsl/issues/632) |
| `rds-databases.png` | `/rds` | Optional: seed via `rds-smoke.sh` / Create database e2e; empty OK |
| `apigateway-rest-apis.png` | `/apigateway/rest-apis` | Optional: seed via `apigw-rest-smoke.sh`; empty OK |
| `apigateway-rest-api-create.png` | `/apigateway/rest-apis/create` | Create form; capture fills `docs-demo-rest-api` (no submit) · [#613](https://github.com/kgz/stackwrangler/issues/613) |
| `apigateway-rest-api-deploy.png` | `/apigateway/rest-apis/:apiId` Deploy modal | **Seed:** capture creates `docs-demo-rest-deploy` then opens Deploy · [#613](https://github.com/kgz/stackwrangler/issues/613) |
| `sns-topics.png` | `/sns` | Optional: seed via `sns-sqs-fanout-smoke.sh`; empty OK |
| `sqs-queues.png` | `/sqs` | Optional: seed via `sns-sqs-fanout-smoke.sh`; empty OK |
| `sqs-create-queue.png` | `/sqs/create` | Create form (#548); no seed |
| `sqs-queue-detail.png` | `/sqs/queues/:name` | **Seed:** `aws --profile local sqs create-queue --queue-name docs-demo-sqs-625` |
| `kinesis-streams.png` | `/kinesis` | Optional: seed via `kinesis-smoke.sh` / e2e create; empty OK · create/detail [#539](https://github.com/kgz/awsl/issues/539) |
| `logs-log-groups.png` | `/logs` | Optional: seed a log group; empty OK · list capture runs on main |
| `logs-create-log-group.png` | `/logs/create` | Committed PNG; capture test skipped until [#352](https://github.com/kgz/stackwrangler/issues/352) / [#604](https://github.com/kgz/stackwrangler/pull/604) |
| `logs-log-group-detail.png` | `/logs/log-groups/:name` | Committed PNG; capture skipped until #604 + seed `/stackwrangler/docs-608` |
| `logs-log-stream-events.png` | `/logs/log-groups/:name/log-streams/:stream` | Committed PNG; capture skipped until #604 + seed `docs-stream` |
| `architecture-map.png` | `/architecture` | **Seed:** `./bin/architecture-map-trace-path-seed.sh` (asserts `data-testid=architecture-map` + Reachability risk banner). [#946](https://github.com/kgz/stackwrangler/issues/946) |
| `architecture-map-reachability-banner.png` | `/architecture` | Same seed — risk banner + node badges before Trace Path |
| `architecture-map-nlb-preserve-client-ip.png` | `/architecture` | Same seed — Trace Path A=B on `sw-trace-nlb-self` · `BLOCKED: NLB preserve_client_ip loopback` |
| `architecture-map-trace-path-hairpin.png` | `/architecture` | Same seed — hairpin hop cards (network-blocked chip) |
| `architecture-map-trace-path-sg-mismatch.png` | `/architecture` | Same seed — A=`sw-trace-sg-alb` B=`sw-trace-alb-bad` |
| `architecture-map-trace-path-reachable.png` | `/architecture` | Same seed — A=`sw-trace-sg-alb` B=`sw-trace-alb-ok` |
| `architecture-map-findings-drawer.png` | `/architecture` | Same seed — Findings only + click `sw-trace-alb-bad` |
| `architecture-map-nacl-finding.png` | `/architecture` | **Seed on main:** `./bin/architecture-map-trace-path-seed.sh` plus ad-hoc NACL return-deny on `sw-trace-app-a` (capture session; no dedicated `bin/` NACL seed yet). NACL / VPC endpoint / Lambda-in-VPC / policy-deny fixture packs + smokes land with the hop-pack cut *(next cut)* — not on `main` yet. No live VPCE / Lambda-in-VPC / policy-deny UI shots. |

### Seed — `docs-demo-sfn` (Start execution modal)

Linux host; stack already up (`./bin/stackwrangler up`). Pass `--endpoint-url http://127.0.0.1:4566` for Step Functions — the managed `local` profile `services` block may omit `stepfunctions`.

```bash
EP=http://127.0.0.1:4566
export AWS_ACCESS_KEY_ID=stackwrangler AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler AWS_DEFAULT_REGION=us-east-1
aws() { command aws --endpoint-url "$EP" --region us-east-1 "$@"; }
TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"states.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
DEF='{"Comment":"docs","StartAt":"Hi","States":{"Hi":{"Type":"Pass","Result":{"ok":true},"End":true}}}'
aws iam create-role \
  --role-name docs-demo-sfn-role \
  --assume-role-policy-document "$TRUST"
ROLE_ARN=$(aws iam get-role --role-name docs-demo-sfn-role \
  --query Role.Arn --output text)
aws stepfunctions create-state-machine \
  --name docs-demo-sfn \
  --definition "$DEF" \
  --role-arn "$ROLE_ARN"
./bin/stackwrangler console   # http://127.0.0.1:3000
./bin/docs-capture.sh -g 'start execution'
```

No seed for a new shot → file **Doc:**; do not invent images or use `design/**/refs/` AWS recon PNGs.
