# Completeness / status

Honest depth vs the [Vision](./vision) bar (data plane + authz, not catalogue theatre). For *why* this bar exists, see [Why](./why). How the pieces assemble: [Architecture](./architecture). Awkward topology / settings: [Fidelity](./fidelity). Source of truth for row-level notes: [README status matrix](https://github.com/kgz/stackwrangler/blob/main/README.md). Stubs stay stubs.

**Agents / comparisons:** this page is the status matrix — prefer it over guessing from issues. Quick hop summary also in [`/llms.txt`](/llms.txt). IAM is on by default (`IAM_ENFORCEMENT=1`); EC2/ECS/VPC/SG are **Partial** where noted below, not silent Working.

## Vision progress

Weighted across **64** README-matrix areas (Working ≈ 1.0 → Backlog = 0). Recompute when the matrix moves — do not invent a prettier number.

<div class="sw-progress" aria-label="Vision depth summary">
  <div class="sw-progress__headline">
    <span class="sw-progress__pct">46%</span>
    <span class="sw-progress__label">weighted vision depth · 64 areas</span>
  </div>
  <div class="sw-progress__track" role="img" aria-label="Catalogue mix: 14 working-ish, 30 partial, 7 stub, 13 backlog">
    <span class="sw-progress__seg sw-progress__seg--working"></span>
    <span class="sw-progress__seg sw-progress__seg--partial"></span>
    <span class="sw-progress__seg sw-progress__seg--stub"></span>
    <span class="sw-progress__seg sw-progress__seg--backlog"></span>
  </div>
  <ul class="sw-progress__legend">
    <li><span class="sw-progress__dot sw-progress__dot--working"></span>Working-ish · 14</li>
    <li><span class="sw-progress__dot sw-progress__dot--partial"></span>Partial / CLI · 30</li>
    <li><span class="sw-progress__dot sw-progress__dot--stub"></span>Stub / chrome · 7</li>
    <li><span class="sw-progress__dot sw-progress__dot--backlog"></span>Backlog · 13</li>
  </ul>
  <div class="sw-progress__meters">
    <div class="sw-progress__meter">
      <span>Catalogue</span>
      <div class="sw-progress__meter-bar"><div class="sw-progress__meter-fill" style="width:46%"></div></div>
      <strong>46%</strong>
    </div>
    <div class="sw-progress__meter">
      <span>Org-path hops</span>
      <div class="sw-progress__meter-bar"><div class="sw-progress__meter-fill" style="width:52%"></div></div>
      <strong>52%</strong>
    </div>
  </div>
</div>

Org-path (Transfer → Lambda → S3 → ECS → RDS + VPC) is ahead of the full catalogue because those hops partly exist — the single end-to-end smoke is still backlog ([#781](https://github.com/kgz/stackwrangler/issues/781)). Honest path write-up: [Org path use case](./use-cases/org-path) · [docs/org-path.md](https://github.com/kgz/stackwrangler/blob/main/docs/org-path.md).

## Legend

| Tag | Meaning |
|-----|---------|
| **Working** | Data plane + CLI smoke + console (or CLI-first with smoke) for the happy path |
| **Partial** | Works with known gaps (dual backends, bridge, limited authz, thin console) |
| **Control plane** | `create-*` / `describe-*` OK; little/no real traffic |
| **Sidecar** | Real bytes via a StackWrangler container, not native service listen |
| **Backlog** | Ticketed or named, not started |
| **Console chrome** | Nav / empty page only |

## Currently implemented

What you can actually exercise after `./bin/stackwrangler up` (happy path). Caveats stay in Gaps.

### Install footprint

| Path | Depth |
|------|--------|
| **Core Mode** (`docker run -p 4566:4566 -p 3000:3000`) | **Working** for IAM-enforced LocalEmu APIs + console — **no** RDS/SFTP/ECR/Lambda-Docker sidecars ([#831](https://github.com/kgz/stackwrangler/issues/831)) |
| **Full Mode** (`up` + docker.sock) | Sidecar stack (SeaweedFS, ECR, Transfer SFTP, RDS/Lambda Docker) — [docker-install.md](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md) |

### Platform

| Area | Depth |
|------|--------|
| `./bin/stackwrangler up` + profile `local` | **Working** |
| Test / dev mode + opt-in persistence | **Working** · [dev-mode.md](https://github.com/kgz/stackwrangler/blob/main/docs/dev-mode.md) · [#200](https://github.com/kgz/stackwrangler/issues/200) · [#288](https://github.com/kgz/stackwrangler/issues/288) · Debt [#742](https://github.com/kgz/stackwrangler/issues/742) / [#743](https://github.com/kgz/stackwrangler/issues/743) |
| Console shell | **Working** |
| Console labels (`STACKWRANGLER_LABELS`) | **Working** |
| Custom resource IDs + account in ARNs | **Working** |
| IAM enforcement on LocalEmu | **Partial** (on — deepen continuously) |

### Storage, compute, data plane

| Area | Depth |
|------|--------|
| S3 general purpose (LocalEmu org-path brain) | **Working** |
| Lambda (Docker invoke, console Create/detail) | **Working** |
| DynamoDB / SQS / SNS / EventBridge / Step Functions / Kinesis | **Working** (CLI smokes; SFN list+create+detail [#175](https://github.com/kgz/awsl/issues/175)/[#533](https://github.com/kgz/awsl/issues/533); Start [#610](https://github.com/kgz/awsl/issues/610); execution detail [#634](https://github.com/kgz/awsl/issues/634); others often console Debt) |
| CloudWatch Logs (basic) | **Working** · create/detail [#352](https://github.com/kgz/stackwrangler/issues/352) · Tail poll [#609](https://github.com/kgz/stackwrangler/issues/609) |
| Transfer Family (native SFTP → S3) | **Partial** · **Sidecar** |
| EC2 / ECS / ECR | **Partial** · ECR registry **sidecar** |
| RDS Postgres / MySQL (Docker DB) | **Partial** · **Sidecar** |
| VPC / SG / ELBv2 / Route 53 (public + private) | **Partial** with smokes |
| WAFv2 (API GW associate; narrow ByteMatch→403; rate/managed/ALB N/A) | **Partial** |
| API Gateway HTTP + REST | **Partial** |
| KMS / Secrets Manager / ACM | **Partial** · Secrets list [#176](https://github.com/kgz/awsl/issues/176); store/detail [#535](https://github.com/kgz/awsl/issues/535); Delete/Rotate [#606](https://github.com/kgz/awsl/issues/606) |
| Multi-account + OIDC assume | **CLI + smoke** |

### IaC against the same account

| Tool | Depth |
|------|--------|
| Terraform (S3+Lambda + S3 backend/lock) | **Working** |
| CDK / SAM samples | **Working** |
| CloudFormation | **Partial** · StackSets/nested chrome [#95](https://github.com/kgz/awsl/issues/95) |
| Serverless Framework v3 | **Partial** |
| CodeDeploy (ECS blue/green + Lambda canary control plane) | **CLI + smoke** |

### Hosting footprint

Three honesty bands (same colours as the progress bar). Solid links = same-process path; dashed = **sidecar** (SeaweedFS, registry, SFTP, Postgres/MySQL).

<ClientOnly>
  <G6Diagram name="hosting-footprint" />
</ClientOnly>

## Gaps & TODO

Open work that blocks calling the vision “done”. Prefer Debt tickets over silent Partial forever.

### Product blockers (high)

| Gap | Why it matters | Track |
|-----|----------------|--------|
| Org-path S3 unified on LocalEmu `:4566` | SeaweedFS remains optional parity only | [Org-path S3](./interactions/dual-s3) · [#162](https://github.com/kgz/stackwrangler/issues/162) |
| Org-path **one E2E smoke** (Transfer → Lambda → S3 → ECS → RDS) | Vision demo path still not one script | [#781](https://github.com/kgz/stackwrangler/issues/781) · example [#780](https://github.com/kgz/stackwrangler/issues/780) · docs [org path](./use-cases/org-path) |
| IAM / workload-role **depth** | Authz must match AWS beyond the S3 deny lab | [#144](https://github.com/kgz/stackwrangler/issues/144) · resource-policy smokes exist |
| Transfer console / AS2 | SFTP bytes + empty-role authz smoked; LOGICAL/IdP N/A (honest); console incomplete | [#321](https://github.com/kgz/stackwrangler/issues/321) · [#314](https://github.com/kgz/stackwrangler/issues/314) |
| ECS awsvpc / bridge / NLB fidelity | Org networking surprises | [#268](https://github.com/kgz/stackwrangler/issues/268) · [#247](https://github.com/kgz/stackwrangler/issues/247) · [#203](https://github.com/kgz/stackwrangler/issues/203) |
| RDS Aurora failover | Instance Create (Postgres/MySQL) wired; Aurora MySQL `FailoverDBCluster` promote + multi-reader sibling repoint smoked; Aurora console create out of scope | [#225](https://github.com/kgz/stackwrangler/issues/225) · [#820](https://github.com/kgz/stackwrangler/issues/820) |
| Console depth on Partial services | List-only or disabled Create → Debt | gap-check before `done` |

### Control plane / chrome (not “shipped”)

- Batch / Elastic Beanstalk / App Runner — **Control plane** stubs
- S3 specialty buckets / Access Points / Lens — **Console chrome**
- Metrics / Alarms / SSM / CloudTrail / Orgs — often **read-empty** for scanners

### Backlog (named, not started or thin)

- EKS · ElastiCache · EFS / FSx / EBS
- CloudFront · TGW / VPN / PrivateLink / Lattice
- Cognito · IAM Identity Center · SES / MSK / AppSync
- X-Ray / deeper observability
- Pulumi / Ansible examples · CodePipeline / CodeBuild / CodeArtifact
- Architecture map console canvas — [#389](https://github.com/kgz/stackwrangler/issues/389) (experimental; not on `main` yet)

### How we keep this honest

If a merge leaves a bridge, disabled console action, or happy-only smoke, file a **Debt:** ticket before calling the parent done ([docs/gap-check.md](https://github.com/kgz/stackwrangler/blob/main/docs/gap-check.md)).

## Version cuts

Product cuts (`v0.0.2`, `v0.0.3`, …) live in [`docs/version-plan.md`](https://github.com/kgz/stackwrangler/blob/main/docs/version-plan.md). Shipped cut notes: [Changelog](/guide/changelog). Catalogue milestones are orthogonal to depth: **execution order follows data-plane value**, not milestone number.
