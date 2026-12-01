# Service status

Working / Partial / control-plane depth for the local stack. Product pitch and quick start live in the [root README](../README.md). Vision: [vision.md](vision.md). Public docs: [docs-site/](../docs-site/) → [kgz.github.io/stackwrangler](https://kgz.github.io/stackwrangler/) (Pages after public).

## Status legend

| Tag | Meaning |
|-----|---------|
| **Working** | Data plane + CLI smoke + console for the happy path |
| **Partial** | Works with known gaps (dual backends, bridge, limited authz) |
| **Control plane** | `create-*` / `describe-*` OK; little/no real traffic |
| **CLI + smoke** | Script/example works; **no console** (or thin) |
| **Console chrome** | Nav / empty page only |
| **Sidecar** | Real bytes via stackwrangler container, not native service listen |
| **Backlog** | Ticketed, not started |
| **Local smokes** | Proven with `./smokes/<area>/*-smoke.sh` (no GitHub Actions e2e) |


## Platform / core

| Area | Status | Notes |
|------|--------|--------|
| `./bin/stackwrangler up` + profile `local` | **Working** | Compose + managed AWS profile |
| Test / dev mode + opt-in persistence | **Working** | `up --test`\|`--dev`; `--dev` → `STACKWRANGLER_PERSISTENCE=1` + `.awsbox/dev` (LocalEmu+ECR) + `seaweed-data-dev`; `reset` wipes LocalEmu/Seaweed/ECR/RDS vols (RDS wipe smoked); multi-service recreate smoke; TF S3+DDB empty plan after recreate ([#742](https://github.com/kgz/stackwrangler/issues/742)); Postgres SQL persist via [#705](https://github.com/kgz/stackwrangler/issues/705); MySQL/Aurora SQL persist via [#743](https://github.com/kgz/stackwrangler/issues/743) · [dev-mode.md](dev-mode.md) · [#200](https://github.com/kgz/stackwrangler/issues/200) · [#288](https://github.com/kgz/stackwrangler/issues/288) |
| Console shell (grey rose) | **Working** | Chrome from `design/stackwrangler-console` · S3 + built-service pages match mocks · unwired controls disabled → [#355](https://github.com/kgz/awsl/issues/355), [#357](https://github.com/kgz/awsl/issues/357) |
| Console labels | **Working** | `STACKWRANGLER_LABELS` file kept outside the repo · [labels.md](labels.md) · `./smokes/account/labels-smoke.sh` |
| Org-path S3 brain | **Working** | Console/`local`/Transfer/Lambda/IaC → LocalEmu `:4566` · Seaweed `:8333` optional parity only · [s3-backends.md](s3-backends.md) · [org-path.md](org-path.md) · `./smokes/s3/s3-org-path-brain-smoke.sh` |
| IAM enforcement | **Partial** | simulate `./smokes/security/iam-simulate-policy-smoke.sh` · resource policies `./smokes/security/resource-policy-smoke.sh` · role path ARN `./smokes/security/iam-role-path-arn-smoke.sh` · cross-account [#233](https://github.com/kgz/awsl/issues/233) · workload roles [#144](https://github.com/kgz/awsl/issues/144) |
| IAM enforcement | **Partial** | resource policies `./smokes/security/resource-policy-smoke.sh` · cross-account `./smokes/security/resource-policy-cross-account-smoke.sh` · role path ARN `./smokes/security/iam-role-path-arn-smoke.sh` · workload roles [#144](https://github.com/kgz/awsl/issues/144) |
| IAM enforcement | **Partial** | simulate `./smokes/security/iam-simulate-policy-smoke.sh` · resource policies `./smokes/security/resource-policy-smoke.sh` · alarm/SNS sub ARN `./smokes/security/iam-alarm-sns-sub-arn-smoke.sh` · cross-account [#233](https://github.com/kgz/awsl/issues/233) · workload roles [#144](https://github.com/kgz/awsl/issues/144) |
| IAM enforcement | **Partial** | resource policies `./smokes/security/resource-policy-smoke.sh` · cross-account `./smokes/security/resource-policy-cross-account-smoke.sh` · workload roles [#144](https://github.com/kgz/awsl/issues/144) |
| Custom resource IDs + account in ARNs | **Working** | `_custom_id_` tag · [custom-ids.md](custom-ids.md) · `./smokes/account/custom-id-smoke.sh` |
| Local smokes / Playwright | **Local smokes** | No GHA e2e (by design) |


## Storage & objects

| Service | CLI / data | Console | Status |
|---------|------------|---------|--------|
| S3 general purpose | LocalEmu objects (org path) + optional Seaweed parity | Buckets / objects / preview | **Working** (org-path LocalEmu) |
| S3 specialty / Access Points / Lens | — | Empty states | **Console chrome** · disabled controls [#355](https://github.com/kgz/awsl/issues/355) |
| Transfer Family | API + native SFTP (SSH keys) → S3; outbound connectors (`StartFileTransfer` → remote SFTP) | Servers list/detail · create user / import key · connectors: [#313](https://github.com/kgz/awsl/issues/313) | **Partial** (`docs/transfer.md`) · LOGICAL/custom IdP N/A (honest refuse) · retrieve/AS2 [#314](https://github.com/kgz/awsl/issues/314) · delete/remove key [#357](https://github.com/kgz/awsl/issues/357) |
| EFS / FSx / EBS | — | — | **Backlog** |

Smokes: `./smokes/s3/s3-org-path-brain-smoke.sh`, `./smokes/s3/s3-parity.sh`, `./smokes/transfer/transfer-smoke.sh`, `./smokes/transfer/transfer-key-smoke.sh`, `./smokes/transfer/transfer-dataplane-smoke.sh`, `./smokes/transfer/transfer-authz-smoke.sh`, `./smokes/transfer/transfer-connector-smoke.sh`


## Compute & containers

| Service | CLI / data | Console | Status |
|---------|------------|---------|--------|
| Lambda | Docker invoke · VPC → host services ([lambda-vpc.md](lambda-vpc.md)) | Functions · Create · detail/Code (Monaco Format + format-before-deploy) | **Working** (authz depth → [#144](https://github.com/kgz/awsl/issues/144)) · VPC host maps VPC-only ([#187](https://github.com/kgz/awsl/issues/187)) · Create/detail UI [#351](https://github.com/kgz/awsl/issues/351) · Monaco Format [#482](https://github.com/kgz/stackwrangler/issues/482) · list Actions [#357](https://github.com/kgz/awsl/issues/357) |
| EC2 | Docker instances · IMDSv2 instance-profile creds · user data · SSM `SendCommand` | Instances list + detail · Launch stub | **Partial** · Launch wizard [#544](https://github.com/kgz/awsl/issues/544) (from [#146](https://github.com/kgz/awsl/issues/146)) |
| ECS | Docker tasks · secrets/`valueFrom` · `user` / `privileged` / `ulimits` / `dockerLabels` / `workingDirectory` · host ports · EC2 container instances · desiredCount replacement · bridge ports → target groups · CodeDeploy blue/green · pull from ECR URI | Clusters create + detail · Run task / Create service · task Stop · awslogs → CloudWatch Logs | **Partial** · awsvpc ENI [#268](https://github.com/kgz/awsl/issues/268) · EC2 services [#207](https://github.com/kgz/awsl/issues/207) · bridge targets vs instance-IP health [#247](https://github.com/kgz/awsl/issues/247) · VPC NLB listeners [#203](https://github.com/kgz/awsl/issues/203) · console run/service/logs [#545](https://github.com/kgz/awsl/issues/545) · task-def Docker mapping gaps below |
| ECR | create-repository · `get-login-password` · push/pull `repositoryUri` hostname (TLS via `ecr-hostname`) and `127.0.0.1:5000/<repo>` · OCI image index tags (BuildKit provenance) · catalog resync after LocalEmu restart · ECS/Lambda image `<account>.dkr.ecr.<region>.amazonaws.com/<repo>:<tag>` (needs `ecr:BatchGetImage`) | — | **Partial** · console [#217](https://github.com/kgz/awsl/issues/217) · `./bin/stackwrangler-hosts ecr-apply` for hosts + docker CA |
| Batch | compute env + job queue (moto) | — | **Control plane** · [batch-stubs.md](batch-stubs.md) · jobs [#335](https://github.com/kgz/awsl/issues/335) · authz [#334](https://github.com/kgz/awsl/issues/334) · console [#337](https://github.com/kgz/awsl/issues/337) |
| Elastic Beanstalk | create/describe application | — | **Control plane** · [batch-stubs.md](batch-stubs.md) · env [#335](https://github.com/kgz/awsl/issues/335) · authz [#334](https://github.com/kgz/awsl/issues/334) · console [#337](https://github.com/kgz/awsl/issues/337) |
| App Runner | list-* empty stub | — | **Control plane** · [batch-stubs.md](batch-stubs.md) · CreateService [#335](https://github.com/kgz/awsl/issues/335) · authz [#334](https://github.com/kgz/awsl/issues/334) · console [#337](https://github.com/kgz/awsl/issues/337) |
| Auto Scaling / Application Auto Scaling | ASG create/set-desired/describe · register scalable target | — | **CLI + smoke** · real ECS hosts [#207](https://github.com/kgz/awsl/issues/207) · authz [#334](https://github.com/kgz/awsl/issues/334) · console [#337](https://github.com/kgz/awsl/issues/337) · [batch-stubs.md](batch-stubs.md) |
| EKS | — | — | **Backlog** |

**ECS `containerDefinitions` → Docker (task manager):** mapped — `image`, `command`, `entryPoint`, `environment` / `secrets`, `portMappings`, `mountPoints`, `cpu`, `memory` / `memoryReservation`, `healthCheck`, `user` (`uid` / `uid:gid` / `name` / `name:group`), `privileged`, `ulimits`, `dockerLabels` (user labels first; reserved `localemu.*` always win), `workingDirectory`. Always adds `NET_ADMIN` for task-role DNAT. **Not mapped yet** — `readonlyRootFilesystem` (LocalEmu has no rootfs `read_only` / rejects `--read-only` in `additional_flags`), `linuxParameters` (devices / tmpfs / sharedMemorySize / initProcessEnabled / maxSwap / swappiness / capability add·drop beyond that NET_ADMIN), `hostname`, `dnsServers`, `dnsSearchList`, `extraHosts` (emulator injects its own), `logConfiguration` / `firelensConfiguration`, `systemControls`, `dockerSecurityOptions`, `credentialSpecs`, `repositoryCredentials` (aside from the ECR pull path), `links`, `dependsOn`, `stopTimeout` / `startTimeout`, `interactive` / `pseudoTerminal`.

Smokes: Lambda via console/CLI · `./smokes/lambda/lambda-vpc-smoke.sh` · `./smokes/compute/ecs-smoke.sh` · `./smokes/compute/ecs-authz-smoke.sh` · `./smokes/compute/ecs-bridge-no-iptables-authz-smoke.sh` · `./smokes/compute/ecs-taskdef-smoke.sh` · `./smokes/compute/ecs-host-creds-smoke.sh` · `./smokes/compute/ecs-sqs-queueurl-smoke.sh` · `./smokes/compute/ecs-ec2-smoke.sh` · `./smokes/compute/ec2-smoke.sh` · `./smokes/compute/ec2-imds-smoke.sh` · `./smokes/compute/ec2-authz-smoke.sh` · `./smokes/compute/ecr-smoke.sh` · `./smokes/lambda/lambda-ecr-smoke.sh` · `./smokes/networking/vpc-routing-smoke.sh` · `./smokes/networking/vpc-egress-smoke.sh` · `./smokes/networking/sg-enforcement-smoke.sh` · `./smokes/networking/vpce-private-dns-smoke.sh` · `./smokes/networking/elbv2-smoke.sh` · `./smokes/compute/autoscaling-smoke.sh` · `./smokes/compute/application-autoscaling-smoke.sh` · `./smokes/compute/batch-smoke.sh` · `./smokes/compute/elasticbeanstalk-smoke.sh` · `./smokes/compute/apprunner-smoke.sh`


## Networking

| Service | Status |
|---------|--------|
| Account mirror (`./bin/awsl mirror` / `apply`) | **Partial** — synthetic VPC/subnet/RT/SG + fixture tags · [mirror.md](mirror.md) · `./smokes/account/mirror-tags-smoke.sh` · real-account read [#220](https://github.com/kgz/awsl/issues/220) |
| VPC routes / peering / NAT / gateway endpoints | **Partial** · [vpc-routing.md](vpc-routing.md) · `./smokes/networking/vpc-egress-smoke.sh` · VPC detail console ships under EC2 VPCs |
| VPC security groups | **Partial** · [sg-enforcement.md](sg-enforcement.md) · NLB client/proxy IP at target SG covered [#236](https://github.com/kgz/awsl/issues/236) · VPC Lambda [#237](https://github.com/kgz/awsl/issues/237) · LB SG membership [#768](https://github.com/kgz/stackwrangler/issues/768) · awsvpc no-iptables sidecar [#282](https://github.com/kgz/stackwrangler/issues/282) |
| VPC Interface endpoint private DNS | **Partial** · [vpce-private-dns.md](vpce-private-dns.md) |
| VPC / AZ polish | **Backlog** |
| ALB / NLB / Classic ELB | **Partial** · [elbv2.md](elbv2.md) · console [#241](https://github.com/kgz/awsl/issues/241) · TLS ACM [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener ACM reload [#594](https://github.com/kgz/awsl/issues/594) · HTTP health [#243](https://github.com/kgz/awsl/issues/243) · ECS bridge dial [#247](https://github.com/kgz/awsl/issues/247) · `host_override` across RegisterTargets [#603](https://github.com/kgz/awsl/issues/603) || Route 53 private zones | **Partial** — associated VPC only · `./smokes/networking/r53-private-smoke.sh` · [r53-private.md](r53-private.md) · API Gateway alias connect · console/Lambda [#245](https://github.com/kgz/awsl/issues/245) |
| ALB / NLB / Classic ELB | **Partial** · [elbv2.md](elbv2.md) · console [#241](https://github.com/kgz/awsl/issues/241) · TLS ACM [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener ACM reload [#594](https://github.com/kgz/awsl/issues/594) · RemoveListenerCertificates / clear-default reload [#628](https://github.com/kgz/awsl/issues/628) · HTTP health [#243](https://github.com/kgz/awsl/issues/243) · ECS bridge smoke loopback forwarder [#247](https://github.com/kgz/awsl/issues/247) |
| Route 53 private zones | **Partial** — associated VPC only · `./smokes/networking/r53-private-smoke.sh` · [r53-private.md](r53-private.md) · API Gateway alias connect · console/Lambda [#245](https://github.com/kgz/awsl/issues/245) |
| ALB / NLB / Classic ELB | **Partial** · [elbv2.md](elbv2.md) · console [#241](https://github.com/kgz/awsl/issues/241) · TLS ACM [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener ACM reload [#594](https://github.com/kgz/awsl/issues/594) · HTTPS ALB ACM reload [#629](https://github.com/kgz/awsl/issues/629) · HTTP health [#243](https://github.com/kgz/awsl/issues/243) · ECS bridge dial [#247](https://github.com/kgz/awsl/issues/247) · `host_override` across RegisterTargets [#603](https://github.com/kgz/awsl/issues/603) || Route 53 private zones | **Partial** — associated VPC only · `./smokes/networking/r53-private-smoke.sh` · [r53-private.md](r53-private.md) · API Gateway alias connect · console/Lambda [#245](https://github.com/kgz/awsl/issues/245) |

| ALB / NLB / Classic ELB | **Partial** · [elbv2.md](elbv2.md) · console [#241](https://github.com/kgz/awsl/issues/241) · TLS ACM [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener ACM reload [#594](https://github.com/kgz/awsl/issues/594) · RemoveListenerCertificates / clear-default reload [#628](https://github.com/kgz/awsl/issues/628) · HTTPS ALB ACM reload [#629](https://github.com/kgz/awsl/issues/629) · HTTP health [#243](https://github.com/kgz/awsl/issues/243) · ECS bridge dial [#247](https://github.com/kgz/awsl/issues/247) · `host_override` across RegisterTargets [#603](https://github.com/kgz/awsl/issues/603) |
| Route 53 private zones | **Partial** — associated VPC only · `./smokes/networking/r53-private-smoke.sh` · Lambda DNS `./smokes/networking/r53-lambda-private-dns-smoke.sh` · console `/route53/hosted-zones` · [r53-private.md](r53-private.md) · shared LB dataplane address called out · API Gateway alias / public zones [#300](https://github.com/kgz/awsl/issues/300) |
| Route 53 hosted zones + records | **Partial** — public A/alias/CNAME + dig in-emulator · `./smokes/networking/route53-smoke.sh` · console `/route53/hosted-zones` · [r53.md](r53.md) · host dig / API GW alias [#300](https://github.com/kgz/awsl/issues/300) |
| WAFv2 | **Partial** — create/associate API GW stage · rule eval **not** real edge WAF · [waf.md](waf.md) · console [#324](https://github.com/kgz/awsl/issues/324) · CFN [#325](https://github.com/kgz/awsl/issues/325) · edge eval [#326](https://github.com/kgz/awsl/issues/326) |
| CloudFront | **Backlog** (likely control-plane first) |
| TGW / VPN / PrivateLink / Lattice | **Backlog** |

Smoke: `./smokes/account/mirror-smoke.sh` · `./smokes/account/mirror-tags-smoke.sh` · `./smokes/networking/r53-private-smoke.sh` · `./smokes/networking/waf-smoke.sh` · `./smokes/networking/waf-authz-smoke.sh`
| Route 53 hosted zones + records | **Partial** — public A/alias/CNAME + dig in-emulator + host DNS port · `./smokes/networking/route53-smoke.sh` · [r53.md](r53.md) · console [#245](https://github.com/kgz/awsl/issues/245) |
| WAFv2 / CloudFront | **Backlog** (likely control-plane first) |
| TGW / VPN / PrivateLink / Lattice | **Backlog** |

Smoke: `./smokes/account/mirror-smoke.sh` · `./smokes/account/mirror-tags-smoke.sh` · `./smokes/networking/route53-smoke.sh` · `./smokes/networking/r53-private-smoke.sh`

Smoke: `./smokes/account/mirror-smoke.sh` · `./smokes/account/mirror-tags-smoke.sh` · `./smokes/networking/route53-smoke.sh` · `./smokes/networking/r53-private-smoke.sh` · `./smokes/networking/r53-lambda-private-dns-smoke.sh` · `./smokes/networking/waf-smoke.sh` · `./smokes/networking/waf-authz-smoke.sh`


## Data stores

| RDS (Postgres) | Docker DB via `RDS_DOCKER_BACKEND` | Databases + Create + `psql` hint | **Working** (instance create/list/detail) · Aurora console out of scope |
| RDS (MySQL / Aurora MySQL) | Docker DB · writer/reader · `rds!` secret · FailoverDBCluster · multi-reader repoint | Databases + Create (MySQL instance) + `mysql` hint | **Partial** · Aurora via CLI smoke + failover [#225](https://github.com/kgz/awsl/issues/225) · multi-reader [#820](https://github.com/kgz/stackwrangler/issues/820) |
| DynamoDB | put/get · GSI query · scan filter · conditional writes · UpdateItem expressions · TransactWriteItems · TTL sweep · IAM on table/index ARNs · index `aws:ResourceTag` inherits table tags | Tables list | **Working** (CLI) · console list [#174](https://github.com/kgz/awsl/issues/174) · create/detail [#549](https://github.com/kgz/awsl/issues/549) · `./smokes/data/dynamodb-depth-smoke.sh` · Batch/Transact table-scoped IAM [#306](https://github.com/kgz/awsl/issues/306) · index `aws:ResourceTag` [#307](https://github.com/kgz/awsl/issues/307) |
| DynamoDB | put/get · GSI query · scan filter · conditional writes · UpdateItem expressions · TransactWriteItems · TTL sweep · IAM on table/index ARNs | Tables list | **Working** (CLI) · console list [#174](https://github.com/kgz/awsl/issues/174) · create/detail [#549](https://github.com/kgz/awsl/issues/549) · `./smokes/data/dynamodb-depth-smoke.sh` · Batch/Transact table-scoped IAM · index `aws:ResourceTag` [#307](https://github.com/kgz/awsl/issues/307) |
| DynamoDB | put/get · GSI query · scan filter · conditional writes · UpdateItem expressions · TransactWriteItems · TTL sweep · IAM on table/index ARNs · table resource policy + `aws:SourceVpce` | Tables list | **Working** (CLI) · console list [#174](https://github.com/kgz/awsl/issues/174) · create/detail [#549](https://github.com/kgz/awsl/issues/549) · `./smokes/data/dynamodb-depth-smoke.sh` · `./smokes/data/dynamodb-resource-policy-smoke.sh` · Batch/Transact table-scoped IAM [#306](https://github.com/kgz/awsl/issues/306) · index `aws:ResourceTag` [#307](https://github.com/kgz/awsl/issues/307) |
| ElastiCache / other DBs | — | — | **Backlog** |

Smoke: `./smokes/data/rds-smoke.sh` · sad: `./smokes/data/rds-authz-smoke.sh` (needs host `psql`) · MySQL/Aurora: `./smokes/data/rds-mysql-smoke.sh` · persist recreate: `./smokes/data/rds-mysql-persist-recreate-smoke.sh`, `./smokes/data/rds-aurora-mysql-persist-recreate-smoke.sh` (needs host `mysql`)


## Messaging & integration

| SQS | LocalEmu send/receive | list (+ empty) | **Working** · thin console list [#167](https://github.com/kgz/awsl/issues/167) · create/detail/send [#548](https://github.com/kgz/awsl/issues/548) · [sqs.md](sqs.md) |
| SNS | publish · MaximumMessageSize ≤1 MiB · SQS fan-out (queue policy / `SourceArn`; refuse `alias/aws/sqs` and a CMK without an SNS key grant) | — | **Working** (CLI) · console Topics list/create/detail [#172](https://github.com/kgz/awsl/issues/172) / [#546](https://github.com/kgz/awsl/issues/546) · `./smokes/messaging/sns-sqs-fanout-smoke.sh` · `./smokes/messaging/sns-max-message-size-smoke.sh` |
| EventBridge | put-events + rule · scheduled `rate()` rule → Lambda (disable stops it; no invoke permission = no fire) | rules + event buses list | **Working** · thin console list [#173](https://github.com/kgz/awsl/issues/173) · create/detail [#552](https://github.com/kgz/awsl/issues/552) · [slice](../examples/serverless-v3-rest/slices/schedule/README.md) · cadence [#317](https://github.com/kgz/awsl/issues/317) |
| Step Functions | Pass state machine | list (+ empty) · detail Start | **Working** · thin console list [#175](https://github.com/kgz/awsl/issues/175) · create/detail [#533](https://github.com/kgz/awsl/issues/533) · Start execution [#610](https://github.com/kgz/awsl/issues/610) |
| Kinesis | put/get records | — | **Working** (CLI) · console list/create/detail/delete [#178](https://github.com/kgz/awsl/issues/178) / [#539](https://github.com/kgz/awsl/issues/539) |
| SNS | publish · MaximumMessageSize ≤1 MiB · SQS fan-out (queue policy / `SourceArn`; refuse `alias/aws/sqs` and a CMK without an SNS key grant) | — | **Working** (CLI) · console Topics list (#172) · create/detail [#546](https://github.com/kgz/awsl/issues/546) · `./smokes/messaging/sns-sqs-fanout-smoke.sh` · `./smokes/messaging/sns-max-message-size-smoke.sh` |
| EventBridge | put-events + rule · scheduled `rate()` rule → Lambda (disable stops it; no invoke permission = no fire) | rules + event buses list · create rule / create bus · rule detail (pattern/schedule + targets) | **Working** · console create/detail [#552](https://github.com/kgz/awsl/issues/552) (list [#173](https://github.com/kgz/awsl/issues/173)) · [slice](../examples/serverless-v3-rest/slices/schedule/README.md) · cadence [#317](https://github.com/kgz/awsl/issues/317) |
| EventBridge | put-events + rule · scheduled `rate()` rule → Lambda (disable stops it; no invoke permission = no fire) | rules + event buses list · create rule / create bus · rule detail · delete / edit / put-targets | **Working** · console delete/edit/targets [#630](https://github.com/kgz/awsl/issues/630) (create/detail [#552](https://github.com/kgz/awsl/issues/552), list [#173](https://github.com/kgz/awsl/issues/173)) · [slice](../examples/serverless-v3-rest/slices/schedule/README.md) · cadence [#317](https://github.com/kgz/awsl/issues/317) |
| EventBridge Scheduler | group + one-off `at(...)` → SQS (`SERVICES` includes `scheduler`) | — | **Working** (CLI) · [#662](https://github.com/kgz/awsl/issues/662) · `./smokes/messaging/scheduler-smoke.sh` |
| Step Functions | Pass state machine | list (+ empty) | **Working** · thin console list [#175](https://github.com/kgz/awsl/issues/175) · create/detail [#533](https://github.com/kgz/awsl/issues/533) |
| Kinesis | put/get records | — | **Working** (CLI) · console list/create/detail/delete/put/retention/encryption/tags [#178](https://github.com/kgz/awsl/issues/178) / [#539](https://github.com/kgz/awsl/issues/539) / [#615](https://github.com/kgz/awsl/issues/615) |
| MSK / SES / AppSync | — | — | **Backlog** |

Smoke: `./smokes/messaging/sqs-smoke.sh` · `./smokes/messaging/sns-smoke.sh` · `./smokes/messaging/sns-max-message-size-smoke.sh` · `./smokes/messaging/sns-sqs-fanout-smoke.sh` · `./smokes/messaging/events-smoke.sh` · `./smokes/messaging/scheduler-smoke.sh` · `./smokes/messaging/sfn-smoke.sh` · `./smokes/messaging/kinesis-smoke.sh` · `./smokes/data/dynamodb-depth-smoke.sh` · `./smokes/messaging/events-schedule-smoke.sh` · `./smokes/lambda/sqs-lambda-dlq-smoke.sh` (+ `*-authz-smoke.sh`)


## Security & identity

| Service | CLI / data | Console | Status |
|---------|------------|---------|--------|
| IAM users + AccessDenied lab | Enforced on LocalEmu S3 demo | Users + lab | **Partial** · simulate `./smokes/security/iam-simulate-policy-smoke.sh` · resource policies `./smokes/security/resource-policy-smoke.sh` · workload roles [#144](https://github.com/kgz/awsl/issues/144) · Create/detail UI [#353](https://github.com/kgz/awsl/issues/353) · roles [#251](https://github.com/kgz/awsl/issues/251) |
| IAM OIDC / web identity | `AssumeRoleWithWebIdentity` checks a local JWKS; trust `StringEquals`/`StringLike` on `<issuer>:sub` and `:aud`. `repo:org/*` matches every repo in the org (risky). `iam:PassRole` is limited by `iam:PassedToService` | — | **CLI + smoke** · [oidc.md](oidc.md) · service-origin `kms:ViaService` / `aws:SourceArn` [#223](https://github.com/kgz/awsl/issues/223) |
| IAM users + AccessDenied lab | Enforced on LocalEmu S3 demo | Users + lab | **Partial** · resource policies `./smokes/security/resource-policy-smoke.sh` · workload roles [#144](https://github.com/kgz/awsl/issues/144) · Create/detail UI [#353](https://github.com/kgz/awsl/issues/353) · roles [#251](https://github.com/kgz/awsl/issues/251) |
| IAM OIDC / web identity | `AssumeRoleWithWebIdentity` checks a local JWKS; trust `StringEquals`/`StringLike` on `<issuer>:sub` and `:aud`. `repo:org/*` matches every repo in the org (risky). `iam:PassRole` is limited by `iam:PassedToService`. `iam:PermissionsBoundary` set on CreateRole / role-policy ops ([#525](https://github.com/kgz/stackwrangler/issues/525)); `iam:PolicyARN` on Attach/Detach*Policy ([#648](https://github.com/kgz/stackwrangler/issues/648)) | — | **CLI + smoke** · [oidc.md](oidc.md) · service-origin `kms:ViaService` / `aws:SourceArn` [#223](https://github.com/kgz/awsl/issues/223); SNS Subscribe keys [#518](https://github.com/kgz/stackwrangler/issues/518) |
| IAM users + AccessDenied lab | Enforced on LocalEmu S3 demo | Users + lab | **Partial** · resource policies `./smokes/security/resource-policy-smoke.sh` · workload roles [#144](https://github.com/kgz/awsl/issues/144) · Create/detail UI [#353](https://github.com/kgz/awsl/issues/353) · roles [#251](https://github.com/kgz/awsl/issues/251) |
| IAM OIDC / web identity | `AssumeRoleWithWebIdentity` checks a local JWKS; trust `StringEquals`/`StringLike` on `<issuer>:sub` and `:aud`. `repo:org/*` matches every repo in the org (risky). `iam:PassRole` is limited by `iam:PassedToService` (incl. EC2 instance profiles). S3 / Secrets Manager / SSM set mediated `kms:ViaService` (+ `kms:ResourceAliases` for CMK aliases) | — | **CLI + smoke** · [oidc.md](oidc.md) · `service-origin-condition-keys-smoke.sh` · `kms-via-secrets-aliases-smoke.sh` |
| STS | Enabled | — | **Control plane** (polish backlog) |
| KMS | encrypt/decrypt · key policy on Encrypt/Decrypt/GenerateDataKey | list (+ empty) | **Partial** · key policy `./smokes/security/resource-policy-smoke.sh` · console CMK list [#177](https://github.com/kgz/awsl/issues/177) · create/detail [#540](https://github.com/kgz/awsl/issues/540) |
| Secrets Manager | create/get · resource policy on Get/Describe | list (+ empty) | **Partial** · resource policy `./smokes/security/resource-policy-smoke.sh` · thin console list [#176](https://github.com/kgz/awsl/issues/176) · store/detail [#535](https://github.com/kgz/awsl/issues/535) |
| Multiple accounts | Key→account, isolated state, cross-account AssumeRole + resource policies | — | **CLI + smoke** · [multi-account.md](multi-account.md) |
| ACM | request / import / describe / list · ARN on API custom domain + ALB HTTPS listener ([acm.md](acm.md)) | list + detail ([#333](https://github.com/kgz/stackwrangler/issues/333)) | **Partial** · TLS handshake [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener reload [#594](https://github.com/kgz/awsl/issues/594) |
| ACM | request / import / describe / list · ARN on API custom domain + ALB HTTPS listener ([acm.md](acm.md)) | list + detail ([#333](https://github.com/kgz/stackwrangler/issues/333)) | **Partial** · TLS handshake [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener reload [#594](https://github.com/kgz/awsl/issues/594) · Remove / clear-default reload [#628](https://github.com/kgz/awsl/issues/628) |
| ACM | request / import / describe / list · ARN on API custom domain + ALB HTTPS listener ([acm.md](acm.md)) | list + detail ([#333](https://github.com/kgz/stackwrangler/issues/333)) | **Partial** · TLS handshake [#242](https://github.com/kgz/awsl/issues/242) · ModifyListener reload [#594](https://github.com/kgz/awsl/issues/594) · HTTPS ALB [#629](https://github.com/kgz/awsl/issues/629) |
| Cognito / detection | — | — | **Backlog** |
| IAM Identity Center | — | — | **Backlog** |
| Prowler posture scan | Isolated CLI smoke vs LocalEmu | — | **Working** (scoped) · full catalog [#197](https://github.com/kgz/awsl/issues/197) · [prowler.md](prowler.md) |

Smoke: `./smokes/security/iam-access-denied.sh` · `./smokes/security/resource-policy-smoke.sh` · `./smokes/security/resource-policy-cross-account-smoke.sh` · `./smokes/security/oidc-smoke.sh` · `./smokes/security/acm-smoke.sh` · `./smokes/security/prowler-smoke.sh` · `./smokes/security/multi-account-smoke.sh` · real AWS (~$0): `./smokes/parity/aws-parity-iam-denied.sh` ([aws-parity-agent-iam.md](aws-parity-agent-iam.md))  
CFN parity (local + real, short-lived): `./smokes/parity/aws-parity-cfn-s3-lambda.sh` · sad: `./smokes/parity/aws-parity-cfn-authz.sh` ([aws-parity-cfn.md](aws-parity-cfn.md))  
HF cheap parity (#296/#297/#190/#294/#230 VPCE; skipped WAF/R53/Transfer/…): `./smokes/parity/aws-parity-hf-cheap.sh` ([aws-parity-hf-cheap.md](aws-parity-hf-cheap.md))


## Observability & account

| Service | CLI / data | Console | Status |
|---------|------------|---------|--------|
| CloudWatch Logs | Log groups | Log groups | **Working** (basic) · sad [#169](https://github.com/kgz/awsl/issues/169) · create/detail UI [#352](https://github.com/kgz/awsl/issues/352) |
| API Gateway HTTP | APIs | HTTP APIs list + detail (routes / integrations / stages / invoke) · [#354](https://github.com/kgz/stackwrangler/issues/354) | **Partial** · sad [#170](https://github.com/kgz/awsl/issues/170) |
| API Gateway REST (v1) | OpenAPI import · `aws_proxy` · REQUEST authorizers · custom domain Host + base path · VPC_LINK → NLB · API keys + usage plans (`x-api-key`, throttle, quota; IAM `apigateway:<verb>` on path ARNs incl. `/restapis/*`, `/tags`, `/domainnames`, v2 `/apis`) ([apigw-rest.md](apigw-rest.md)) | REST APIs create/deploy + resource/method editing · list/detail ([#543](https://github.com/kgz/stackwrangler/issues/543)) · authorizer/Actions [#612](https://github.com/kgz/stackwrangler/issues/612) · keys [#310](https://github.com/kgz/awsl/issues/310) · shot [#613](https://github.com/kgz/stackwrangler/issues/613) | **Partial** · ENI IP [#268](https://github.com/kgz/awsl/issues/268) · usage reporting [#309](https://github.com/kgz/awsl/issues/309) |
| API Gateway REST (v1) | OpenAPI import · `aws_proxy` · REQUEST authorizers · custom domain Host + base path · VPC_LINK → NLB · API keys + usage plans (`x-api-key`, throttle, quota; IAM `apigateway:<verb>` on path ARNs incl. `/restapis/*`, `/tags`, `/domainnames`, v2 `/apis`) ([apigw-rest.md](apigw-rest.md)) | REST APIs create/deploy + resource/method editing · list/detail ([#543](https://github.com/kgz/stackwrangler/issues/543)) · integ picker [#616](https://github.com/kgz/stackwrangler/issues/616) · authorizer/Actions [#612](https://github.com/kgz/stackwrangler/issues/612) · keys [#310](https://github.com/kgz/awsl/issues/310) · shot [#613](https://github.com/kgz/stackwrangler/issues/613) | **Partial** · ENI IP [#268](https://github.com/kgz/awsl/issues/268) · usage reporting [#309](https://github.com/kgz/awsl/issues/309) |
| Metrics / Alarms / SSM / CloudTrail / Orgs (empty reads) | Enabled for scanners (Prowler) | — | **Partial** (read-empty) · [#198](https://github.com/kgz/awsl/issues/198) · [prowler.md](prowler.md) |
| X-Ray / deeper observability | — | — | **Backlog** |

Smokes: `./smokes/apigw/apigw-smoke.sh` · `./smokes/apigw/apigw-authz-smoke.sh` · `./smokes/apigw/apigw-iam-smoke.sh` · `./smokes/apigw/apigw-rest-smoke.sh` · `./smokes/apigw/apigw-nlb-ecs-smoke.sh` · `./smokes/apigw/apigw-usage-plan-smoke.sh` · `./smokes/apigw/apigw-proxy-body-smoke.sh`


## IaC & deploy

| Tool | Status |
|------|--------|
| Terraform S3+Lambda | **Working** (`examples/terraform/…`, local apply) |
| Terraform S3 backend + lock | **Working** ([terraform-stackwrangler.md](terraform-stackwrangler.md), `examples/terraform/stackwrangler-backend/`) · empty plan after LocalEmu recreate [#742](https://github.com/kgz/stackwrangler/issues/742) |
| Dev apply hook on `up` | **CLI + smoke** — `STACKWRANGLER_DEV_APPLY_HOOK` / `.awsbox/dev-apply-hook` after healthy ([#290](https://github.com/kgz/stackwrangler/issues/290)); `--dev` wiring [#288](https://github.com/kgz/stackwrangler/issues/288) · `./smokes/iac/dev-apply-hook-smoke.sh` |
| CloudFormation | **Partial** — failed create rolls back and delete-stack removes resources ([#212](https://github.com/kgz/awsl/issues/212)); in-place rollback / Snapshot [#228](https://github.com/kgz/awsl/issues/228); stacks UI + Create stack (upload/paste, poll) [#93](https://github.com/kgz/awsl/issues/93); update/change sets [#94](https://github.com/kgz/awsl/issues/94); StackSets list + nested nav chrome [#95](https://github.com/kgz/awsl/issues/95) ([cfn-stacksets-nested.md](cfn-stacksets-nested.md)) · write-path audit [#147](https://github.com/kgz/awsl/issues/147) done; drift/notifications Debt [#564](https://github.com/kgz/stackwrangler/issues/564) |
| CDK / SAM samples | **Working** (smokes against local CFN) |
| Serverless Framework v3 | **Partial** — `examples/serverless-v3-rest` · [serverless-stackwrangler.md](serverless-stackwrangler.md) · authorizer http-event [#328](https://github.com/kgz/awsl/issues/328) · domain-manager [#329](https://github.com/kgz/awsl/issues/329) · sad missing-ssm [#330](https://github.com/kgz/awsl/issues/330) |
| Pulumi / Ansible examples | **Backlog** |
| CodeDeploy | **CLI + smoke** — ECS blue/green + Lambda canary DG (control plane) · `./smokes/compute/codedeploy-smoke.sh` · deny CreateApplication · `./smokes/compute/codedeploy-authz-smoke.sh` · slice `examples/serverless-v3-rest/slices/codedeploy/` · alias weight [#340](https://github.com/kgz/awsl/issues/340) · console [#341](https://github.com/kgz/awsl/issues/341) |
| CodePipeline / Build / Artifact | **Backlog** |

Smokes: `./smokes/iac/iac-smoke.sh`, `AWSBOX_TERRAFORM_BACKEND_SMOKE=1 ./smokes/iac/terraform-backend-smoke.sh`, `./smokes/iac/terraform-backend-persist-recreate-smoke.sh`, `./smokes/iac/dev-apply-hook-smoke.sh`, `./smokes/iac/cfn-smoke.sh`, `./smokes/iac/cfn-lifecycle-smoke.sh`, `./smokes/iac/cdk-smoke.sh`, `./smokes/iac/sam-smoke.sh`, `./smokes/iac/serverless-v3-smoke.sh`, `./smokes/iac/serverless-v3-sad-smoke.sh`, `./smokes/compute/codedeploy-smoke.sh`, `./smokes/compute/codedeploy-authz-smoke.sh`


## Org staging path (target)

VPC → Transfer/SFTP → Lambda → S3 → ECS → RDS — epic [#90](https://github.com/kgz/stackwrangler/issues/90) / path [#91](https://github.com/kgz/stackwrangler/issues/91). Cut: **v0.1.0**. Stranger-facing write-up: [org-path.md](org-path.md) · [docs-site use case](../docs-site/guide/use-cases/org-path.md).

**Path overall: Partial** — hops smoked; chained example + E2E not on `main` yet. Do **not** claim Working until [#781](https://github.com/kgz/stackwrangler/issues/781) lands green.

| Hop | Today |
|-----|--------|
| Transfer bytes | **Partial** native SSH-key SFTP → LocalEmu S3 |
| Lambda / S3 / ECS / RDS | **Partial**–**Working** pieces exist (hop smokes) |
| Dual S3 vs one brain | **Documented split** · ship-bar unify / non-silent switch [#162](https://github.com/kgz/stackwrangler/issues/162) |
| Terraform org-path example | **Backlog** → [#780](https://github.com/kgz/stackwrangler/issues/780) |
| Full E2E one smoke | **Backlog** → [#781](https://github.com/kgz/stackwrangler/issues/781) |
| Path docs | **Partial** — [org-path.md](org-path.md) · [#782](https://github.com/kgz/stackwrangler/issues/782) |


