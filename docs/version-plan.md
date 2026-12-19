# Product version plan

**Persona:** a normal IT / CRM hosting company — multi-tenant or single-tenant CRM, B2B SFTP, APIs, workers, Postgres/MySQL, Redis, object storage, email, containers behind ALB/NLB, secrets, IAM, observability, IaC. Not every AWS SKU.

**Bar (vision):** data plane + authz for included services; console create/detail for shipped surfaces; stubs only where honestly labelled.

**Axes:** milestone = **pillar** (category); **label** = product cut. Current cut: [CURRENT_RELEASE](CURRENT_RELEASE).

**Priority order:** public basic release → core-stack bugs → security/authz (false confidence) → core debt/docs. Everything else = backlog with **no** version label.

---

## Pillars

Milestones are categories, not versions. Prefer these names (no `v1 —` prefix on new milestones):

| Pillar | Owns |
|--------|------|
| **Platform** | Public OSS, install, docs-site, console chrome, release engineering; architecture-map **shell** only when not path-analysis |
| **Identity & authz** | IAM/STS, KMS, Secrets, Cognito, condition keys, resource policies, Simulate* |
| **Compute** | Lambda, ECS, EC2, ECR, ASG |
| **Object storage** | S3 |
| **Data stores** | DynamoDB, RDS/Aurora, cache, files |
| **Messaging** | SQS, SNS, EventBridge, Step Functions, Kinesis |
| **API Gateway** | HTTP + REST |
| **Networking** | VPC, ELB, WAF, DNS, CDN, ACM-on-listeners (control-plane fidelity) |
| **Topology & reachability** | Architecture-map **path trace / local Reachability Analyzer mode**, hairpinning & network honesty audits, map node-tree navigation, **Draft Mode → agent intent JSON/MCP** (not UI HCL AST rewrite). **In-map only** — not a separate product. Founding inspiration for stackwrangler |
| **IaC** | CloudFormation, CDK, SAM, Terraform, Serverless samples |
| **Observability** | Logs, Metrics, Alarms, X-Ray stubs |
| **Data movement** | Transfer, Backup, DMS |
| **Org path** | Multi-service learning/staging path + dev-mode persistence |
| **Account & FinOps** | Orgs, Budgets, RAM, mirror tooling |
| **Enterprise networking** | TGW, VPN, Network Firewall / FMS |
| **Delivery tools** | CodePipeline, CodeBuild, CodeDeploy |
| **Stubs / out-of-footprint** | AI/ML, niche IaC, analytics lakes — almost never labelled |

Assign by *where the behaviour lives*. Platform for install/docs/chrome/release; map **reachability / path honesty** → **Topology & reachability**.

---

## Scoring

Project #8 fields **Impact** and **Effort** (numbers 1–5). Set with `./bin/issue-score.sh`.

### Impact

| Score | Meaning |
|-------|---------|
| **5** | False confidence / prod-break risk: local allows what AWS denies, or omits a check so a design that “works locally” fails or is insecure in prod |
| **4** | Core-path wrongness or hard block for public install/docs |
| **3** | Real gap on core stack with workaround; or important docs/debt for a shipped surface |
| **2** | Polish / secondary console depth / non-critical core debt |
| **1** | Niche, out-of-footprint, or speculative (`idea`) |

### Effort

| Score | Meaning |
|-------|---------|
| **1** | ≤ ~half day, small AC, localized |
| **2** | ~1 day, one service |
| **3** | 2–3 days or cross-cutting but clear |
| **4** | Multi-day / multi-service |
| **5** | Epic / unknown / needs design spike |

`priority_key = Impact * 10 - Effort` — sort key only.

---

## Core stack

README rows already Working/Partial for the hosting path: S3, IAM/STS, Lambda, ECS/EC2, ECR, APIGW, SQS/SNS/EB/SFN/Kinesis, RDS/DynamoDB, KMS/Secrets, CW Logs, VPC/ELB/SG (as shipped), CFN/CDK/SAM/TF.

New catalogue services stay **unlabelled** until a cut is deliberately opened for them.

---

## Cuts

### v0.0.1 — Baseline (historical)

First tagged account. Leftovers finish or roll forward unlabelled / into a matching later cut.

### v0.0.2 — Public *(shipped 2026-11-07)*

Install path, docs-site minimum, public hygiene. Gate: `public-ready` or blocks first public OSS cut.

### v0.0.3 — Trust *(shipped 2026-11-08)*

Core-stack bugs + security/authz that create false confidence. Gate: Impact ≥ 4 (Impact 5 always). 

### v0.0.4 — Accuracy *(shipped 2026-11-09)*

Core Debt/docs/smoke-matrix/console depth on already-shipped services. Gate: Impact ≥ 3.

### v0.0.5 — Security / deps *(shipped 2026-11-09)*

Dependabot + lockfile hygiene on shipped surfaces; IAM ARN/condition-key fidelity (role path, PolicyARN, ESM, alarm/SNS, EC2 VPC tags, KMS ViaService/aliases); EventBridge Scheduler SERVICES + schedule-group ARNs + trust SourceArn/SourceAccount; dual-target `./bin/parity`.

### v0.0.6 — Maturity / testing *(shipped 2026-11-11)*

Make shipped behaviour **provable**: grow dual-side cheap parity, close high-impact fidelity gaps on ECR/ECS/CFN/R53/SG, stable gateway CA for ECS HTTPS. Gate: Impact ≥ 3 for core-stack smoke/parity/proof gaps; Impact ≥ 2 OK for CI/docs that unlock that proof.

### v0.0.7 — Dev persistence / local fidelity *(shipped 2026-11-14)*

Persistent/dev-mode LocalEmu (restore, warm restart, mode selection) plus core ECS/RDS/IAM fidelity blockers that break real local stacks. Gate: Impact ≥ 4 (`high-focus`). Prefer restore/data-plane hard blocks and false-confidence authz/runtime mismatches over catalogue stubs.

### v0.0.8 — Escaped local fidelity *(shipped 2026-11-21)*

Patch cut for high-impact defects that escaped v0.0.7: `up --dev` restore/resume, ELB persistence + SG membership, ECS port/TLS injection, RDS MySQL SAN. Gate: Impact ≥ 4 on core local-runtime / restore fidelity. Prefer hard blocks and false-confidence mismatches over catalogue width.

### v0.1.0 — Org path *(shipped 2026-11-22)*

Transfer→…→RDS learning/staging path honest end-to-end; path-critical only.

**Ship bar (met):** a stranger can `./bin/stackwrangler up`, apply the org-path example, put a file through SFTP, and see Lambda → S3 → ECS → RDS complete with the **same** resources in CLI, console, and IaC (LocalEmu S3 brain). Limits documented. Not hosting-company ready (`v1.0.0`).

### v0.1.1 — Prove + path UI *(shipped 2026-11-22)*

Prove shipped behaviour (free local parity on CI, smoke-matrix sad/authz on core, persist/restore hard blocks) and close **org-path / shipped-core** console holes (Transfer user/key, path authz). Soft WIP ~15 labelled.

**Ship bar (met):** free-ci parity runs on PRs; core sad/authz gaps closed or ticketed honestly; Transfer create-user/SSH-key UI + SFTP-byte authz honest for the org path; prove-coverage via `./bin/coverage-report.sh` held or rising (matrix + test-paths + free-ci). Not catalogue width / not `v1.0.0`.

### v0.1.2 — Escaped prove/path fidelity *(shipped 2026-11-26)*

Patch cut for high-impact defects that escape v0.1.1 on prove/CI, org-path console, or persist/restore. Gate: Impact ≥ 4 path/runtime/proof-critical. Do not dump catalogue width here.

**Ship bar (met):** free-ci green on batch tip; real AWS `CreateTags` rejects `aws:` keys; curated CI smokes + CreateAction / Lambda mem·CPU / ELBv2 / Aurora failover / ECR·ECS·ELBv2 console / reserved tags / ECS service restore landed. Not catalogue width / not `v1.0.0`.

### v0.1.3 — Escaped core fidelity *(shipped 2026-12-01)*

Patch lane for high-impact defects that escape v0.1.2 on core runtime, prove/CI, or shipped-console honesty. Gate: Impact ≥ 4 path/runtime/proof-critical. Do not dump catalogue width here.

**Ship bar (met):** ACM persist; SQS ESM keep on failed Lambda restore; Aurora stable cluster endpoint + failover persist + multi-reader repoint + ReaderEndpoint; RDS `host.docker.internal` Describe address + container TLS SANs; delete removes RDS data volumes. Not catalogue width / not `v1.0.0`.

### v0.1.4 — Core Mode *(shipped)*

Single-container first-run (`docker run -p 4566:4566 -p 3000:3000`, no host sock / `--network host` / `~/.aws` mutation) while Full Mode (`up` / sock) stays. Gate: Core Mode path-critical + related persist/prove. Do not dump catalogue width here.

### v0.1.5 — Console create/detail *(shipped)*

Shipped-surface console create/detail Debt (ECR, DynamoDB, KMS, Secrets, EventBridge, SFN, CW Logs, APIGW, RDS params, CFN drift, Transfer connectors, …). Gate: console depth on already-shipped services (Impact ≥ 2 OK for this cut). Soft WIP exceeded on purpose for a joint console-tour batch.

### v0.1.6 — Lambda / ESM / APIGW fidelity *(shipped)*

Lambda REPORT/Init Duration, custom-runtime CA, ESM NotFound honesty, HTTP API detail, editor polish. Gate: compute + API Gateway fidelity on shipped surfaces.

### v0.1.7 — Networking polish *(shipped)*

ALB rule transforms, SG multi-ARN parity, Route 53 console/alias, awsvpc iptables, ACM console/DNS validation. Gate: ELB / VPC / R53 / ACM polish on shipped networking.

### v0.1.8 — WAF / Firewall edge *(shipped)*

WAFv2 console + CFN + rule evaluation; Network Firewall / Firewall Manager console + dataplane Debt. Gate: edge/security-cluster Debt scored for this cut. Score before implementing.

### v0.1.9 — Architecture map / topology *(shipped 2026-12-17)*

Productize the live-account **honesty map** (land [#389](https://github.com/kgz/stackwrangler/issues/389) off experimental), mega-org UX, and **in-map** Trace Path / reachability (founding hairpin story) — not a separate Reachability Analyzer product.

**Gate:** architecture-map / Topology & reachability surface; Impact ≥ 3 (Impact ≥ 4 for Trace Path core + hairpin). Soft WIP may exceed ~15 on purpose for a joint map batch — demote Draft Mode / deep check packs / BYO baseline if the cut bloats.

**Ship bar (target):** stranger `up` + seed → `/architecture-map` usable; sidebar tree; Findings + hide-Allow / ×N usable on mega-org; Trace Path MVP with ≥1 hairpin lab; latency budget held or [#913](https://github.com/kgz/stackwrangler/issues/913) landed; docs in `architecture-map-org.md`. Draft→agent TF and remaining hop packs moved to `v1.0.0` (Impact 4 items only).

**Next after ship:** `v1.0.0` hosting-company declaration (not catalogue dump).

### Unlabelled backlog

Catalogue width (ElastiCache, Cognito, SES, Code*, FinOps, TGW, AI stubs, niche IaC, …). Milestone only. Label `v1.0.0` only per the scope in that cut. Draft Mode / MCP / deep reachability children stay here until pulled into a cut.

### v1.0.0 — Hosting-company ready *(shipped 2026-12-19)*

Declaration cut after `v0.1.9` map productization (and prior `v0.1.4`–`v0.1.8`). Open deliberately; do not park catalogue Debt here by default.

**Scope (deps + gate):**

- Dependabot lane [#956](https://github.com/kgz/stackwrangler/issues/956): land #953, #804, #952, #936, #805, #954 (**without `typescript` 7** — breaks `tsc -b`), #862/#863; close #803 (serverless 3→4 in the v3 example); ignore `typescript` / `serverless` majors in `dependabot.yml`.
- CI guard [#957](https://github.com/kgz/stackwrangler/issues/957): typecheck + build `console/` and `docs-site/` on PRs so dep bumps are actually gated.
- High-focus Debt (#302 partial — rest moves to v1.0.1 with #980, #977): [#344](https://github.com/kgz/stackwrangler/issues/344), [#329](https://github.com/kgz/stackwrangler/issues/329), [#317](https://github.com/kgz/stackwrangler/issues/317), [#302](https://github.com/kgz/stackwrangler/issues/302).
- Reachability packs deferred from `v0.1.9` (Impact 4): #925 NACL ephemeral ports, #926 VPC endpoints, #927 Lambda-in-VPC, #929 DNS flags / resource-policy deny.
- Agent intent: #932 draft intent JSON schema + `/api/draft/spec`.
- Docs: #946 Trace Path / reachability screenshots + changelog.

**Ship bar (target):** Dependabot lane landed as of the batch merge (PRs opened after it, plus code scanning, roll to v1.0.1 hygiene); `smokes-ci` + `parity-free` + console build green on `main`; gap-check + `./bin/coverage-report.sh` held. Persona gaps (ElastiCache, SES, CW Metrics/Alarms, IAM console) stay unlabelled unless pulled in deliberately.

**Next after ship:** `v1.0.1` patch — cut hygiene (open Code scanning alerts + remaining Dependabot) plus any escaped defects. Theme width stays unlabelled. See [versioning.md — Cut hygiene](versioning.md#cut-hygiene-every-cut--code-scanning--dependabot).

### v1.0.1 — Hosting-company patch *(shipped 2026-12-19)*

Cut hygiene + leftovers from `v1.0.0`. Gate: Impact ≥ 3 escaped defects, hygiene, or deferred v1.0.0 scope.

**Scope:**

- Hygiene: code scanning [#988](https://github.com/kgz/stackwrangler/issues/988) · Dependabot [#989](https://github.com/kgz/stackwrangler/issues/989).
- Topology load deadline for `/api/draft/spec` + `/_awsl/topology` [#977](https://github.com/kgz/stackwrangler/issues/977).
- Real-AWS parity scripts for NLB / R53 private zone / ECS-on-EC2 [#980](https://github.com/kgz/stackwrangler/issues/980) → closes [#302](https://github.com/kgz/stackwrangler/issues/302) once run (separate cost approval).

**Ship bar:** no open critical/high Dependabot alert on `console/` / `docs-site/`; every open Dependabot PR merged or closed with reason; code-scanning alerts fixed or dismissed; `main` CI green.

**Next after ship:** `v1.0.2` patch: cut hygiene (the Dependabot PRs opened after this batch, plus any new code-scanning alerts) and escaped defects. [#1013](https://github.com/kgz/stackwrangler/issues/1013) (GitHub-runner VPC `RunInstances` drops `:4566`) is parked until its effort is scored.

### v1.0.2 — Hosting-company patch *(active — `CURRENT_RELEASE`)*

Cut hygiene + escaped defects from `v1.0.1`. Gate: Impact ≥ 3 escaped defects or hygiene.

---

## In / out of long-term hosting footprint

**In-scope domains** (eventual Working/Partial): Network, Compute, Data, Integration, API, Security, Ops, Identity/account, Delivery, Enterprise attach (honest stubs OK), Product UX.

**Out of footprint (Stubs pillar, no release label):** AI/ML, IoT, media, WorkSpaces/AppStream, Lightsail, Amplify, MWAA, exotic DBs, Athena/Glue/Lake Formation, QuickSight/EMR, Classic ELB, Global Accelerator, VPC Lattice, EKS (revisit post-v1), Batch/Beanstalk/App Runner dataplanes, MSK/MQ unless forced.

---

## Board views

| View | Filter | Sort |
|------|--------|------|
| **v0.0.2** | `label:v0.0.2` | Impact ↓, Effort ↑ |
| **v0.0.3** | `label:v0.0.3` | Impact ↓, Effort ↑ |
| **v0.0.4** | `label:v0.0.4` | Impact ↓, Effort ↑ |
| **v0.0.5** | `label:v0.0.5` | Impact ↓, Effort ↑ |
| **v0.0.6** | `label:v0.0.6` | Impact ↓, Effort ↑ |
| **v0.0.7** | `label:v0.0.7` | Impact ↓, Effort ↑ |
| **v0.0.8** | `label:v0.0.8` | Impact ↓, Effort ↑ |
| **v0.1.0** | `label:v0.1.0` | Impact ↓, Effort ↑ |
| **v0.1.1** | `label:v0.1.1` | Impact ↓, Effort ↑ |
| **v0.1.2** | `label:v0.1.2` | Impact ↓, Effort ↑ |
| **v0.1.3** | `label:v0.1.3` | Impact ↓, Effort ↑ |
| **v0.1.4** | `label:v0.1.4` | Impact ↓, Effort ↑ |
| **v0.1.5** | `label:v0.1.5` | Impact ↓, Effort ↑ |
| **v0.1.6** | `label:v0.1.6` | Impact ↓, Effort ↑ |
| **v0.1.7** | `label:v0.1.7` | Impact ↓, Effort ↑ |
| **v0.1.8** | `label:v0.1.8` | Impact ↓, Effort ↑ |
| **v0.1.9** | `label:v0.1.9` | Impact ↓, Effort ↑ |
| **v1.0.0** | `label:v1.0.0` | Impact ↓, Effort ↑ |
| **v0.1.4–0.1.8** | `label:v0.1.4 OR … OR label:v0.1.8` | Impact ↓, Effort ↑ |
| **High Impact** | Impact ≥ 4 (or `label:high-focus` until scored) | Impact ↓, Effort ↑ |
| **Unscored** | Impact empty | Updated ↓ |
| **No version** | open + no `v0.*` / `v1.*` release label | Impact ↓ |
| **Default** | full board | Status |

Hide premature views (junk tabs) until those cuts reopen. Create the label + view together when opening a cut. Combined view `v0.1.4–0.1.8` is historical for the five-cut sequence.

**Orchestration:** **Parity test and `release-tag.sh` for cut N require:** previous cut `N-1` already tagged/released, and those merges are on `main`. Exception: a critical blocker on `N-1` waived explicitly in-session.

---

## How to use

1. Filter the board by cut view or `label:v0.0.2` (etc.).
2. New work: pillar + scores; version label only if theme + Impact gate match.
3. Debt: absorb small gaps in-parent; else evaluate-and-place (no auto `CURRENT_RELEASE`).
