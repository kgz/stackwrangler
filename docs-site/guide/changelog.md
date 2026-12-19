# Changelog

Product cuts. GitHub Releases: [kgz/stackwrangler/releases](https://github.com/kgz/stackwrangler/releases). Versioning: [docs/versioning.md](https://github.com/kgz/stackwrangler/blob/main/docs/versioning.md).

## v1.0.1 — Hosting-company patch (2026-12-19)

A safety and speed patch. The map no longer hangs when topology is slow, Aurora and RDS fail clearly when a pinned host port is taken, the real-AWS networking parity checks have now been run, and CI skips tests whose code hasn't changed.

### Fixes

- Topology load has a deadline: `/_awsl/topology` and `/api/draft/spec` return a clear 502 on timeout and the console stops retrying per-service ([#977](https://github.com/kgz/stackwrangler/issues/977), [#1000](https://github.com/kgz/stackwrangler/issues/1000))
- Aurora reader endpoint is host-mapped under `PERSISTENCE=1`; a pinned RDS or Aurora host port already held by another process now returns a clear 400 and cleans up its container, volume and TLS files ([#1014](https://github.com/kgz/stackwrangler/issues/1014), [#1016](https://github.com/kgz/stackwrangler/issues/1016), [#1001](https://github.com/kgz/stackwrangler/issues/1001))
- `coverage-report` free-ci was always 0%; now parses block-style catalog YAML and table rows across blank lines ([#994](https://github.com/kgz/stackwrangler/issues/994), [#1011](https://github.com/kgz/stackwrangler/issues/1011))
- Account mirror smokes work again; `awsl apply` refuses crafted loopback-looking endpoints ([#1020](https://github.com/kgz/stackwrangler/issues/1020))

### Prove

- Real-AWS parity for NLB data plane, Route 53 private zone and ECS-on-EC2 ran and passed in `ap-southeast-2`, with no leftovers ([#302](https://github.com/kgz/stackwrangler/issues/302), [#980](https://github.com/kgz/stackwrangler/issues/980))
- More free checks run in `free-ci`; core-mode and multi-account get their own CI paths ([#998](https://github.com/kgz/stackwrangler/issues/998), [#1003](https://github.com/kgz/stackwrangler/issues/1003), [#1004](https://github.com/kgz/stackwrangler/issues/1004))
- Shared LocalEmu readiness wait across smokes and `bin/parity` ([#1006](https://github.com/kgz/stackwrangler/issues/1006))
- `bin/batch-resource-gate.sh up` serialises LocalEmu stacks across worktrees ([#1018](https://github.com/kgz/stackwrangler/issues/1018))
- SIGPIPE-safe `grep -q` under `pipefail`, with an offline lint in CI ([#1022](https://github.com/kgz/stackwrangler/issues/1022))

### Platform / deps

- CI pass cache: tests whose inputs haven't changed are not re-run ([#992](https://github.com/kgz/stackwrangler/issues/992))
- Cut hygiene: code scanning and Dependabot cleared or dismissed with reasons ([#988](https://github.com/kgz/stackwrangler/issues/988), [#989](https://github.com/kgz/stackwrangler/issues/989))

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v1.0.1
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v1.0.1 up
```


## v1.0.0 — Hosting-company ready (2026-12-19)

The map now finds the next set of networking traps on its own, the Serverless Framework workflow works without editing `serverless.yml`, and every Dependabot bump is gated by a console + docs-site build on PRs. Trace Path extends the v0.1.9 hairpin story to the traps operators hit next. See [Architecture map](/guide/architecture-map) · [Trace Path / reachability](/guide/interactions/architecture-map-trace-path).

### Reachability hop packs

- **NACL ephemeral return** — NACLs are stateless; SGs are not. Forward port open, return 1024–65535 denied → badge + Trace Path return-leg hop ([#925](https://github.com/kgz/stackwrangler/issues/925))
- **VPC endpoint traps** — private DNS off, endpoint SG closed on 443, gateway endpoint missing from the caller route table ([#926](https://github.com/kgz/stackwrangler/issues/926))
- **Lambda in VPC · no egress** — no NAT and no usable endpoint for the services the role needs; subnet capacity heuristic in the drawer ([#927](https://github.com/kgz/stackwrangler/issues/927))
- **DNS flags + policy deny** — `enableDnsSupport` / hostnames off, and **network-blocked** vs **policy-blocked** chips when a bucket / queue / endpoint policy says no on an open path ([#929](https://github.com/kgz/stackwrangler/issues/929))

### Serverless / workloads

- Serverless Framework endpoint override without editing `serverless.yml` (`sls3` preload for SDK v2) ([#344](https://github.com/kgz/stackwrangler/issues/344))
- `serverless-domain-manager` against StackWrangler ([#329](https://github.com/kgz/stackwrangler/issues/329))
- EventBridge AWS cron expressions and cadence beyond `rate(1 minute)` ([#317](https://github.com/kgz/stackwrangler/issues/317))

### Agents

- Draft intent JSON schema + local `GET/HEAD/PUT/DELETE /api/draft/spec` for agents ([#932](https://github.com/kgz/stackwrangler/issues/932))

### Platform / deps

- Dependabot lane landed safely; `typescript` / `serverless` majors ignored in `dependabot.yml` ([#956](https://github.com/kgz/stackwrangler/issues/956))
- `console typecheck + build` and `docs-site build` run on every PR and are required on `main` ([#957](https://github.com/kgz/stackwrangler/issues/957))
- Cut hygiene: every cut inventories code scanning + Dependabot (see [versioning](https://github.com/kgz/stackwrangler/blob/main/docs/versioning.md))

### Docs / promo

- Interactions page + console shots for banner, hairpin, SG mismatch, Findings drawer, NACL finding ([#946](https://github.com/kgz/stackwrangler/issues/946))
- Lab: `./bin/architecture-map-trace-path-seed.sh` · fixtures under `testdata/architecture-map/trace-path-*.fixture.json`

### Prove

- ALB / Fargate real-AWS parity (`v008`); NLB, Route 53 and ECS-on-EC2 parity scripts move to v1.0.1 ([#302](https://github.com/kgz/stackwrangler/issues/302), [#980](https://github.com/kgz/stackwrangler/issues/980))

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v1.0.0
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v1.0.0 up
```


## v0.1.9 — Architecture map / topology (2026-12-17)

A live map of the local account that finds networking mistakes on its own. Open **Architecture** in the console: the graph draws from what is deployed, badges the nodes that would break on real AWS, and **Trace Path** shows the hop that blocks a route — including the NLB hairpin that started it all (`preserve_client_ip` loopback). See [Architecture map](/guide/architecture-map).

### Architecture map

- Live topology graph with VPC grouping, orthogonal connectors, sidebar node tree and `×N` stack collapse ([#389](https://github.com/kgz/stackwrangler/issues/389), [#912](https://github.com/kgz/stackwrangler/issues/912), [#917](https://github.com/kgz/stackwrangler/issues/917), [#920](https://github.com/kgz/stackwrangler/issues/920))
- Server topology snapshot (≤250 ms) ([#913](https://github.com/kgz/stackwrangler/issues/913))
- Optional ECS service / target group / subnet nodes ([#914](https://github.com/kgz/stackwrangler/issues/914))
- IAM Allow edges, dimmed until hover / click ([#916](https://github.com/kgz/stackwrangler/issues/916))

### Auto-detected errors

- Trace Path: pick A → B, see the blocking hop ([#921](https://github.com/kgz/stackwrangler/issues/921))
- **NLB self-connection (hairpin)** — internal NLB + `preserve_client_ip`: a registered target calling its own VIP is dropped; Trace Path A=B shows the loopback block ([#922](https://github.com/kgz/stackwrangler/issues/922))
- ALB / target SG mismatch and cross-zone empty-AZ blackhole ([#923](https://github.com/kgz/stackwrangler/issues/923))
- Fake-public subnet and NAT blackhole / public NAT without Elastic IP ([#924](https://github.com/kgz/stackwrangler/issues/924))
- Passive network audits surfaced as node badges ([#930](https://github.com/kgz/stackwrangler/issues/930))
- Lab seed: `./bin/architecture-map-trace-path-seed.sh`

### Fidelity

- ACM `DescribeCertificate` DNS-validation fix
- Default VPC now gets an internet gateway and `0.0.0.0/0` route, as in AWS

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.9
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.9 up
```


## v0.1.8 — WAF / Firewall edge (2026-12-01)

WAFv2 console + CFN + ByteMatch rule evaluation; Network Firewall console + local EvaluatePacket; Firewall Manager console + SECURITY_GROUPS_COMMON fan-out. Edge/security cluster for StackWrangler.

### WAF / Firewall

- WAFv2 Web ACLs console list and detail ([#324](https://github.com/kgz/stackwrangler/issues/324))
- CloudFormation providers for WAFv2 WebACL + Association ([#325](https://github.com/kgz/stackwrangler/issues/325))
- WAFv2 ByteMatch on API Gateway stages returns 403 ([#326](https://github.com/kgz/stackwrangler/issues/326))
- Network Firewall console list/detail ([#438](https://github.com/kgz/stackwrangler/issues/438))
- Local NFW EvaluatePacket pass/drop path ([#441](https://github.com/kgz/stackwrangler/issues/441))
- Firewall Manager console list and detail ([#439](https://github.com/kgz/stackwrangler/issues/439))
- FMS SECURITY_GROUPS_COMMON fan-out to member accounts ([#442](https://github.com/kgz/stackwrangler/issues/442))

### Prove

- Parity suite `v018` (WAFv2 ByteMatch APIGW; NFW EvaluatePacket local; FMS SG-common local)

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.8
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.8 up
```


## v0.1.7 — Networking polish (2026-12-01)

ELB / VPC / Route 53 / ACM polish on shipped StackWrangler networking: ALB rule transforms, SG multi-ARN parity, awsvpc iptables sidecar, ACM console + DNS validation, Route 53 console/alias.

### Networking

- ALB listener-rule url/host Transforms before actions ([#816](https://github.com/kgz/stackwrangler/issues/816))
- CreateSecurityGroup multi-resource ARN parity ([#813](https://github.com/kgz/stackwrangler/issues/813))
- awsvpc SG via netns sidecar when image lacks iptables ([#282](https://github.com/kgz/stackwrangler/issues/282))
- ACM console + DNS validation automation ([#333](https://github.com/kgz/stackwrangler/issues/333), [#339](https://github.com/kgz/stackwrangler/issues/339))
- Route 53 hosted zones console + API GW alias / public host DNS ([#245](https://github.com/kgz/stackwrangler/issues/245), [#300](https://github.com/kgz/stackwrangler/issues/300))

### Prove

- Parity suite `v017` (free local SG + ALB transforms; CreateAction=CreateVpc sad path documented local-only vs AWS)

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.7
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.7 up
```


## v0.1.6 — Lambda / ESM / APIGW fidelity (2026-12-01)

Compute and API Gateway fidelity on shipped StackWrangler surfaces: Init Duration on cold REPORT, ESM Get/Update when a Failed function is kept, PHP custom-runtime CA, HTTP API detail, Monaco format.

### Lambda / ESM

- REPORT `Init Duration` on cold starts; warm omits it ([#690](https://github.com/kgz/stackwrangler/issues/690))
- Get/UpdateEventSourceMapping for kept mappings whose function is Failed ([#842](https://github.com/kgz/stackwrangler/issues/842))
- PHP custom-runtime GetItem via injected HTTPS CA ([#778](https://github.com/kgz/stackwrangler/issues/778))

### Console / APIGW

- Lambda Monaco Format + format-before-deploy ([#482](https://github.com/kgz/stackwrangler/issues/482))
- HTTP API detail (routes / stages / integrations) ([#354](https://github.com/kgz/stackwrangler/issues/354))

### Prove

- Parity suite `v016` (`lambda-init-duration` dual-target + `esm-failed-fn-get-local`)

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.6
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.6 up
```


## v0.1.5 — Console create/detail (2026-12-01)

Shipped-surface console create/detail depth for StackWrangler: ECR, DynamoDB, KMS, Secrets, EventBridge, Step Functions, CloudWatch Logs, API Gateway, RDS parameter groups, CFN drift/notifications, Transfer connectors, and related Actions.

### Console

- DynamoDB create/detail ([#549](https://github.com/kgz/stackwrangler/issues/549))
- KMS create/detail ([#540](https://github.com/kgz/stackwrangler/issues/540))
- Secrets Manager delete (force) + Rotate stub ([#606](https://github.com/kgz/stackwrangler/issues/606))
- EventBridge bus detail + Scheduler lists ([#631](https://github.com/kgz/stackwrangler/issues/631), [#670](https://github.com/kgz/stackwrangler/issues/670))
- Step Functions execution detail ([#634](https://github.com/kgz/stackwrangler/issues/634))
- CloudWatch Logs Tail poll distinct from Search ([#609](https://github.com/kgz/stackwrangler/issues/609))
- API Gateway REST authorizer + Actions ([#612](https://github.com/kgz/stackwrangler/issues/612))
- RDS parameter groups console ([#733](https://github.com/kgz/stackwrangler/issues/733))
- CFN drift + stack notifications ([#564](https://github.com/kgz/stackwrangler/issues/564))
- Transfer connectors console ([#313](https://github.com/kgz/stackwrangler/issues/313))
- ECR create/delete + push-commands ([#822](https://github.com/kgz/stackwrangler/issues/822))

### Prove

- Free/local parity suite `v015` (`console-surface-apis-local`)

### Install this cut

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.5
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.5 up
```


## v0.1.4 — Core Mode (2026-12-01)

Single-container first-run for StackWrangler: `docker run -p 4566:4566 -p 3000:3000` without host Docker sock, `--network host`, or `~/.aws` mutation. Full Mode (`up` / sock) stays. Persist/prove honesty for a store that fails to save.

### Platform / Core Mode

- Core Mode image entry (`CMD core`) — API `:4566` + console `:3000` in one container ([#831](https://github.com/kgz/stackwrangler/issues/831))
- Persist save-fail surfaces ERROR + `_manifest.json`; siblings still restore ([#843](https://github.com/kgz/stackwrangler/issues/843))
- Free/local parity suite `v014` (`core-mode-local`, `persist-save-fail-local`)

### Install this cut

One `docker run … up` starts the **full account** (Full Mode). For Core Mode first-run without sock/host-net, follow [getting-started](/guide/getting-started) / [docker-install](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md). Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.4
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.4 up
```


## v0.1.3 — Escaped core fidelity (2026-12-01)

Patch cut for high-impact defects that escaped v0.1.2 on core runtime, persist/restore, and Aurora/RDS honesty. Not catalogue width / not `v1.0.0`.

### Persist / restore

- Persist ACM certificates across LocalEmu restart (imported + requested PEM) ([#809](https://github.com/kgz/stackwrangler/issues/809))
- Keep SQS event source mappings when a restored Lambda fails to start ([#836](https://github.com/kgz/stackwrangler/issues/836))

### Data / Aurora / RDS

- Aurora MySQL cluster endpoint host port stays put across `FailoverDBCluster` ([#827](https://github.com/kgz/stackwrangler/issues/827))
- Aurora failover writer + endpoint survive LocalEmu recreate under `PERSISTENCE=1` ([#839](https://github.com/kgz/stackwrangler/issues/839))
- Multi-reader failover: siblings `CHANGE REPLICATION SOURCE` onto the new writer ([#820](https://github.com/kgz/stackwrangler/issues/820))
- Aurora `ReaderEndpoint` stable forwarder round-robins readers ([#845](https://github.com/kgz/stackwrangler/issues/845))
- `Describe*` `Endpoint.Address` is `host.docker.internal` for host + workloads ([#846](https://github.com/kgz/stackwrangler/issues/846))
- MySQL TLS leaf SANs cover container-dial names (`host.docker.internal`, aliases) ([#835](https://github.com/kgz/stackwrangler/issues/835))
- `delete-db-instance` / `delete-db-cluster` remove `localemu-rds-*-data` volumes in `--test` ([#844](https://github.com/kgz/stackwrangler/issues/844))

### Process / docs (on main with this cut)

- Defect labelling: `escaped` / `caught` + optional patch label ([#752](https://github.com/kgz/stackwrangler/issues/752))
- Docs-site trailing-slash 404s under `cleanUrls`

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS (parity), ECR registry, AWS profile `local` (CLI → LocalEmu S3), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.3
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.3 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566` · prove: `./bin/coverage-report.sh` · free-ci: `./bin/parity list --suite free-ci` · curated CI smokes: `./bin/ci-smokes.sh`.

Optional thin host CLI: [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.1.3/stackwrangler).

## v0.1.2 — Escaped prove/path fidelity (2026-11-26)

Patch cut for high-impact defects that escaped v0.1.1 on prove/CI, org-path console, persist/restore, and core runtime fidelity. Not catalogue width / not `v1.0.0`.

### Prove / CI

- Curated local smokes on PRs to `main` (`./bin/ci-smokes.sh` + `smokes-ci` workflow) ([#807](https://github.com/kgz/stackwrangler/issues/807))
- `ec2:CreateAction` on tag-on-create `CreateTags` (wrong-parent deny) ([#669](https://github.com/kgz/stackwrangler/issues/669))

### Identity / EC2 tags

- Reject user-supplied `aws:` EC2 tag keys before IAM (`InvalidParameterValue`); CFN system tags still allowed ([#825](https://github.com/kgz/stackwrangler/issues/825))

### Persist / restore

- ECS services restore and replace stopped tasks after persist / host reboot ([#826](https://github.com/kgz/stackwrangler/issues/826))
- Dev mode: containers `restart: unless-stopped` after host/Docker reboot ([#763](https://github.com/kgz/stackwrangler/issues/763))

### Lambda

- Enforce `MemorySize` as container `mem_limit` ([#688](https://github.com/kgz/stackwrangler/issues/688))
- Scale container `NanoCpus` with `MemorySize` ([#689](https://github.com/kgz/stackwrangler/issues/689))

### Networking / ELBv2

- ALB listeners with non-forward defaults still bind ([#767](https://github.com/kgz/stackwrangler/issues/767))
- ALB listener-rule Transforms (`url-rewrite`, `host-header-rewrite`) ([#766](https://github.com/kgz/stackwrangler/issues/766))
- NLB client IP reaches target security group evaluation ([#236](https://github.com/kgz/stackwrangler/issues/236))

### Data / Aurora

- Aurora MySQL `FailoverDBCluster` promotes a reader without `pg_ctl` ([#225](https://github.com/kgz/stackwrangler/issues/225))

### Console

- ECR list / empty / detail ([#217](https://github.com/kgz/stackwrangler/issues/217))
- ECS Run task / Create service / awslogs ([#545](https://github.com/kgz/stackwrangler/issues/545))
- ELBv2 listeners + target health ([#241](https://github.com/kgz/stackwrangler/issues/241))

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS (parity), ECR registry, AWS profile `local` (CLI → LocalEmu S3), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.2
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.2 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566` · prove: `./bin/coverage-report.sh` · free-ci: `./bin/parity list --suite free-ci` · curated CI smokes: `./bin/ci-smokes.sh`.

Optional thin host CLI: [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.1.2/stackwrangler).

## v0.1.1 — Prove + path UI (2026-11-22)

Prove shipped behaviour and close org-path / shipped-core console holes. Free local parity on CI, smoke-matrix sad/authz honesty, persist/restore hard blocks, Transfer create-user + SFTP authz. Not catalogue width / not `v1.0.0`.

### Prove / CI

- CI job runs `./bin/parity --suite free-ci --target local` on PRs ([#675](https://github.com/kgz/stackwrangler/issues/675))
- Catalogue path-scoped CFN role + SG prefix-list Description into free-ci ([#676](https://github.com/kgz/stackwrangler/issues/676) / [#679](https://github.com/kgz/stackwrangler/issues/679) / [#682](https://github.com/kgz/stackwrangler/issues/682))
- `./bin/coverage-report.sh` (matrix + test-paths + free-ci) wired into gap-check / batch review ([#676](https://github.com/kgz/stackwrangler/issues/676))
- Close high-impact smoke-matrix sad/authz gaps on shipped core ([#677](https://github.com/kgz/stackwrangler/issues/677))

### Path UI / Transfer

- Console: create Transfer user + import SSH key ([#321](https://github.com/kgz/stackwrangler/issues/321))
- SFTP-byte PutObject deny when the Transfer role is empty; LOGICAL homes / custom IdPs documented N/A ([#322](https://github.com/kgz/stackwrangler/issues/322))

### Persist / restore

- Lambda persist restore waits for the gateway before invoke ([#751](https://github.com/kgz/stackwrangler/issues/751))
- Terraform S3+DDB empty plan after LocalEmu recreate ([#742](https://github.com/kgz/stackwrangler/issues/742))
- RDS MySQL + Aurora MySQL SQL + endpoints survive hard recreate (`docker rm` sidecars; volumes kept) ([#743](https://github.com/kgz/stackwrangler/issues/743))

### Platform / smokes

- Docker install leaves `~/.aws` / `~/.stackwrangler` owned by the bind-mount user ([#746](https://github.com/kgz/stackwrangler/issues/746))
- API Gateway IAM beyond keys/usage plans ([#311](https://github.com/kgz/stackwrangler/issues/311))
- Serverless v3 missing-SSM sad smoke ([#330](https://github.com/kgz/stackwrangler/issues/330))

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS (parity), ECR registry, AWS profile `local` (CLI → LocalEmu S3), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.1
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.1 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566` · prove: `./bin/coverage-report.sh` · free-ci: `./bin/parity list --suite free-ci` · [docs/parity-suites.md](https://github.com/kgz/stackwrangler/blob/main/docs/parity-suites.md).

Optional thin host CLI: [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.1.1/stackwrangler).

## v0.1.0 — Org path (2026-11-22)

First coherent product cut: Transfer→…→RDS learning/staging path honest end-to-end. Same resources in CLI, console, and IaC (LocalEmu S3 brain). Path-critical only — not hosting-company ready (`v1.0.0`).

### Org path / S3

- Unify org-path S3 onto LocalEmu `:4566` (console + `aws --profile local` + Transfer/Lambda/IaC); SeaweedFS optional parity only ([#162](https://github.com/kgz/stackwrangler/issues/162))
- Terraform example `examples/terraform/org-path/` (VPC → Transfer → Lambda → S3 → ECS → RDS) ([#780](https://github.com/kgz/stackwrangler/issues/780))
- E2E smoke SFTP → Lambda → LocalEmu S3 → ECS → RDS (+ ECS deny authz) ([#781](https://github.com/kgz/stackwrangler/issues/781))
- Docs: org-path real vs stub + ship bar ([#782](https://github.com/kgz/stackwrangler/issues/782))

### Platform / IaC

- `up` keeps compose overrides (`COMPOSE_EXTRA` / `override.yml` / `.awsbox/compose.local.yml`); dev `restart: unless-stopped` ([#748](https://github.com/kgz/stackwrangler/issues/748))
- RDS/Terraform: Create→Describe no longer stalls for tens of minutes ([#718](https://github.com/kgz/stackwrangler/issues/718))

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS (parity), ECR registry, AWS profile `local` (CLI → LocalEmu S3), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.1.0
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.1.0 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566` · org path: [docs/org-path.md](https://github.com/kgz/stackwrangler/blob/main/docs/org-path.md) · example `examples/terraform/org-path/`.

Optional thin host CLI: [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.1.0/stackwrangler).

## v0.0.8 — Escaped local fidelity (2026-11-21)

Patch cut for high-impact defects that escaped v0.0.7: `up --dev` restore/resume, ELB persistence + SG membership, ECS port/TLS injection, RDS MySQL SAN. Dual-target parity for the AWS-side asserts (#768/#769).

### Install / platform

- Load `.env` before the Seaweed S3 probe; key mismatch fails fast (not “disk full”) ([#749](https://github.com/kgz/stackwrangler/issues/749))
- ECR edge network default moved out of Docker’s address pools; overlap fails `up` early ([#750](https://github.com/kgz/stackwrangler/issues/750))
- `up --dev` works for any host uid (chown LocalEmu state to the image user) ([#754](https://github.com/kgz/stackwrangler/issues/754))

### Dev mode / restore

- Keep compose networks on dev `down` so bridge-mode ECS tasks resume ([#753](https://github.com/kgz/stackwrangler/issues/753))
- ECS restore: resume every container; release ports held by STOPPED tasks; `RESOURCE:PORTS` on placement failure ([#747](https://github.com/kgz/stackwrangler/issues/747))
- Persist ELBv2 (LBs/listeners/rules/TGs) across LocalEmu restart and rebuild the router ([#770](https://github.com/kgz/stackwrangler/issues/770))

### Networking / ECS

- Load balancer is a member of its own security group (target SG references admit health checks) ([#768](https://github.com/kgz/stackwrangler/issues/768))
- awsvpc tasks no longer publish Docker host `PortBindings` (same containerPort can run twice) ([#769](https://github.com/kgz/stackwrangler/issues/769))

### TLS / endpoints

- Don’t overwrite task-def CA env (`setdefault` for `SSL_CERT_FILE` and friends) ([#764](https://github.com/kgz/stackwrangler/issues/764))
- PHP / Java trust the injected `https://` `AWS_ENDPOINT_URL` (`PHP_INI_SCAN_DIR` + Java truststore) ([#771](https://github.com/kgz/stackwrangler/issues/771))
- RDS MySQL serves a SAN’d leaf chained to published `.awsbox/tls/rds-ca.pem` ([#765](https://github.com/kgz/stackwrangler/issues/765))

### Parity

- Dual-target suite `v008`: `ecs-awsvpc-same-port` + `elbv2-sg-member` ([docs/aws-parity-v008.md](https://github.com/kgz/stackwrangler/blob/main/docs/aws-parity-v008.md))

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.8
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.8 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

Optional thin host CLI: [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.8/stackwrangler).

## v0.0.7 — Dev persistence / local fidelity (2026-11-14)

Persistent / always-on local env alongside hermetic test mode: opt-in LocalEmu restore, warm restart, mode CLI, plus ECS/RDS/IAM/ECR fidelity fixes that unblock real Terraform and Serverless stacks.

### Dev mode / persistence

- Opt-in persistence across LocalEmu recreate (`PERSISTENCE=1` / `up --dev`) ([#200](https://github.com/kgz/stackwrangler/issues/200))
- Mode selection: `up --test` / `up --dev`, `reset`, keep-data smokes ([#288](https://github.com/kgz/stackwrangler/issues/288))
- Warm restart: prebuilt images, preserve stopped EC2/ECS/RDS across `down`→`up --dev` ([#289](https://github.com/kgz/stackwrangler/issues/289))
- Dev mode re-applies IaC on up (apply hook) ([#290](https://github.com/kgz/stackwrangler/issues/290))
- Persist Seaweed/LocalEmu S3 storage across recreate ([#712](https://github.com/kgz/stackwrangler/issues/712))
- Restored Lambda: UpdateFunctionCode / delete after Failed restore ([#713](https://github.com/kgz/stackwrangler/issues/713))
- Stop ghost ECS tasks on persist restore ([#716](https://github.com/kgz/stackwrangler/issues/716))
- Drop unrestored SQS ESMs so delete/recreate works after persist ([#717](https://github.com/kgz/stackwrangler/issues/717))
- `sls` / aws-redirect no longer recreates LocalEmu without the user’s compose override ([#714](https://github.com/kgz/stackwrangler/issues/714))

### Compute / ECR / ECS

- ECR IAM checks repository ARN (not account `*`) ([#709](https://github.com/kgz/stackwrangler/issues/709))
- Docker push/pull via `repositoryUri` hostname ([#218](https://github.com/kgz/stackwrangler/issues/218))
- Omit empty `networkConfiguration` for host/bridge ([#708](https://github.com/kgz/stackwrangler/issues/708))
- `memoryReservation` as soft Docker limit; EC2 task defs accept reservation-only ([#715](https://github.com/kgz/stackwrangler/issues/715), [#707](https://github.com/kgz/stackwrangler/issues/707))
- Honor `containerDefinitions.user` (+ privileged / ulimits / dockerLabels / workingDirectory) ([#711](https://github.com/kgz/stackwrangler/issues/711))
- Lambda and EC2 get `https://` `AWS_ENDPOINT_URL` + gateway CA ([#696](https://github.com/kgz/stackwrangler/issues/696))

### RDS / data

- Pin engine versions to exact Docker tags; reject unknowns ([#704](https://github.com/kgz/stackwrangler/issues/704))
- Stable, selectable host port per DB instance ([#705](https://github.com/kgz/stackwrangler/issues/705))
- Parameter groups: `Source=user` for Terraform converge ([#710](https://github.com/kgz/stackwrangler/issues/710))
- Apply DB / cluster parameter groups to Docker containers ([#703](https://github.com/kgz/stackwrangler/issues/703))

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.7
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.7 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

`./bin/stackwrangler up --dev` keeps LocalEmu/Seaweed state across `down`; `./bin/stackwrangler reset` wipes it. Docs: [dev-mode.md](https://github.com/kgz/stackwrangler/blob/main/docs/dev-mode.md).

Optional thin host CLI: [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.7/stackwrangler).

## v0.0.6 — Maturity / testing (2026-11-11)

Close high-impact fidelity gaps on the core hosting path (ECR, ECS, CFN, Route 53, security groups) so local behaviour matches AWS on the smokes we ship, and grow dual-side cheap parity for the ones that stay under cents.

### Compute / ECR / ECS

- ECR records OCI image index pushes (BuildKit provenance) ([#683](https://github.com/kgz/stackwrangler/issues/683))
- ECR catalog resync after LocalEmu restart so tags return without a no-op re-push ([#684](https://github.com/kgz/stackwrangler/issues/684))
- ECS applies container `entryPoint` as docker `--entrypoint` ([#685](https://github.com/kgz/stackwrangler/issues/685))
- ECS SG enforcement exempts task-role credentials and the `AWS_ENDPOINT_URL` VPCE stand-in ([#686](https://github.com/kgz/stackwrangler/issues/686))
- ECS tasks get `https://` `AWS_ENDPOINT_URL` plus a trusted gateway CA so `aws:SecureTransport` matches AWS ([#687](https://github.com/kgz/stackwrangler/issues/687))

### Networking / IAM / CFN

- Security group prefix-list rule `Description` round-trips (Terraform perpetual-diff fix) ([#682](https://github.com/kgz/stackwrangler/issues/682))
- `CreateHostedZone` works when `HostedZoneConfig` omits `Comment` ([#681](https://github.com/kgz/stackwrangler/issues/681))
- CFN path-scoped deploy role: `iam:GetRole` deny on pathless `role/<name>` → rollback/`DELETE_FAILED`; pathless grant → `CREATE_COMPLETE` ([#679](https://github.com/kgz/stackwrangler/issues/679))

### Parity / platform

- Dual-side reusable parity scripts for #679 / #682 (`aws-parity-cfn-path-scoped-role`, `aws-parity-sg-prefixlist-description`) plus shared `smokes/lib/parity-sides.sh` — [aws-parity-batch-2026-11-11.md](https://github.com/kgz/stackwrangler/blob/main/docs/aws-parity-batch-2026-11-11.md)
- Stable LocalEmu gateway CA across recreates (boot.d seed + reuse) so ECS HTTPS trust survives ECR restart smokes

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.6
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.6 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

Optional thin host CLI (wraps the same `docker run`): [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.6/stackwrangler).

## v0.0.5 — Security / deps (2026-11-09)

Close Dependabot on shipped surfaces, fix IAM condition-key / ARN shape gaps that created false confidence locally, enable EventBridge Scheduler in the default service set, and ship a dual-target parity CLI so free real-AWS checks stay cheap and repeatable.

### Dependencies

- Console + docs-site Dependabot clears (DOMPurify, react-router, vite/esbuild) ([#599](https://github.com/kgz/stackwrangler/issues/599))
- Examples Dependabot triage (serverless-v3-rest + CDK locks) ([#600](https://github.com/kgz/stackwrangler/issues/600))

### Identity & authz

- IAM role actions use the full path ARN ([#647](https://github.com/kgz/stackwrangler/issues/647))
- `iam:PolicyARN` on Attach/Detach*Policy ([#648](https://github.com/kgz/stackwrangler/issues/648))
- Event source mapping authz against the mapping ARN ([#649](https://github.com/kgz/stackwrangler/issues/649)); `lambda:FunctionArn` on Update/DeleteEventSourceMapping ([#650](https://github.com/kgz/stackwrangler/issues/650))
- CloudWatch alarm + SNS subscription actions on concrete ARNs ([#651](https://github.com/kgz/stackwrangler/issues/651))
- `ec2:Vpc` / `ec2:ResourceTag` / TagSpecifications `aws:RequestTag` for security groups ([#664](https://github.com/kgz/stackwrangler/issues/664))
- `kms:ViaService` + `kms:ResourceAliases` on Secrets Manager / SSM-mediated decrypt ([#666](https://github.com/kgz/stackwrangler/issues/666))

### Scheduler / messaging

- EventBridge Scheduler enabled in `SERVICES` ([#662](https://github.com/kgz/stackwrangler/issues/662))
- Scheduler IAM ARNs use `schedule-group/` and `schedule/<group>/` ([#663](https://github.com/kgz/stackwrangler/issues/663))
- Scheduler AssumeRole `aws:SourceArn` / `aws:SourceAccount` from the schedule group ([#665](https://github.com/kgz/stackwrangler/issues/665))

### CloudFormation

- Missing `ImportValue` export → `No export named … found` (AWS-shaped) ([#652](https://github.com/kgz/stackwrangler/issues/652))

### Parity / platform

- Dual-target `./bin/parity` suite (`local` + `real`, cost tiers, KMS fixture reuse) for the v0.0.5 checks — [parity-suites.md](https://github.com/kgz/stackwrangler/blob/main/docs/parity-suites.md)

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.5
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.5 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

Optional thin host CLI (wraps the same `docker run`): [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.5/stackwrangler).

## v0.0.4 — Accuracy (2026-11-09)

Depth on services already in the footprint: console create/detail/actions, ELBv2 ACM + health fidelity, ESM/stream correctness, and call-log / smoke coverage — so local behaviour matches AWS more closely than catalogue theatre.

### Console

- CloudWatch Logs create + stream/detail ([#352](https://github.com/kgz/stackwrangler/issues/352)); docs screenshots ([#608](https://github.com/kgz/stackwrangler/issues/608))
- Step Functions create/detail ([#533](https://github.com/kgz/stackwrangler/issues/533)) + Start execution ([#610](https://github.com/kgz/stackwrangler/issues/610))
- Secrets Manager store + detail ([#535](https://github.com/kgz/stackwrangler/issues/535))
- Kinesis create/detail/delete ([#539](https://github.com/kgz/stackwrangler/issues/539)) + put/retention/encryption/tags ([#615](https://github.com/kgz/stackwrangler/issues/615))
- API Gateway REST create/deploy ([#543](https://github.com/kgz/stackwrangler/issues/543)) + method integration picker ([#616](https://github.com/kgz/stackwrangler/issues/616))
- SNS create + topic detail ([#546](https://github.com/kgz/stackwrangler/issues/546)); delete + Create subscription ([#622](https://github.com/kgz/stackwrangler/issues/622))
- SQS create/detail/send ([#548](https://github.com/kgz/stackwrangler/issues/548)); receive/purge ([#627](https://github.com/kgz/stackwrangler/issues/627))
- EventBridge create + rule detail ([#552](https://github.com/kgz/stackwrangler/issues/552)); delete / edit / put-targets ([#630](https://github.com/kgz/stackwrangler/issues/630))

### Networking / ELBv2

- Listeners present ACM certificates ([#242](https://github.com/kgz/stackwrangler/issues/242))
- HTTP health checks honour path + matcher ([#243](https://github.com/kgz/stackwrangler/issues/243))
- ECS bridge TG health via host ports ([#247](https://github.com/kgz/stackwrangler/issues/247))
- ModifyListener / AddListenerCertificates ACM reload ([#594](https://github.com/kgz/stackwrangler/issues/594)); RemoveListenerCertificates / clear-default ([#628](https://github.com/kgz/stackwrangler/issues/628)); HTTPS ALB ACM smoke ([#629](https://github.com/kgz/stackwrangler/issues/629))
- `host_override` preserved across RegisterTargets ([#603](https://github.com/kgz/stackwrangler/issues/603))

### Compute / integration fidelity

- UpdateEventSourceMapping VT / MaximumConcurrency validation ([#367](https://github.com/kgz/stackwrangler/issues/367))
- Kinesis/DynamoDB stream ESM credential-refresh smoke ([#477](https://github.com/kgz/stackwrangler/issues/477))
- SQS FIFO ESM MaximumConcurrency message-group ordering ([#499](https://github.com/kgz/stackwrangler/issues/499))
- Per-workload API call log (CloudTrail-lite) ([#194](https://github.com/kgz/stackwrangler/issues/194)); ECS/CLI workload smoke ([#602](https://github.com/kgz/stackwrangler/issues/602))

### Platform / docs

- Batch LocalEmu resource gate (one stack at a time)
- Docs-site Search Console meta, `robots.txt`, sitemap, OG/JSON-LD
- KMS parity fixtures (`alias/sw-parity-fixture-*`) — reuse instead of stacking 7-day CMK residuals

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.4
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.4 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

Optional thin host CLI (wraps the same `docker run`): [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.4/stackwrangler).

## v0.0.3 — Trust (2026-11-08)

Authz that used to look green locally and lie: caller/RoleARN IAM on CFN, DynamoDB resource policies + SourceVpce, Simulate*, PermissionsBoundary / SNS subscribe condition keys, Lambda ECR pull, cross-account resource policies, service-origin ViaService, and deploy-as-role for Serverless.

### Identity & authz

- IAM `SimulateCustomPolicy` / `SimulatePrincipalPolicy` ([#517](https://github.com/kgz/stackwrangler/issues/517))
- `iam:PermissionsBoundary` on CreateRole / AttachRolePolicy ([#525](https://github.com/kgz/stackwrangler/issues/525))
- `sns:Protocol` / `sns:Endpoint` on Subscribe ([#518](https://github.com/kgz/stackwrangler/issues/518))
- DynamoDB table resource policies + `aws:SourceVpce` ([#516](https://github.com/kgz/stackwrangler/issues/516))
- Cross-account resource policy smoke (secrets / KMS / S3) ([#233](https://github.com/kgz/stackwrangler/issues/233))
- Service-origin keys (`kms:ViaService`, `aws:SourceArn` / `SourceAccount`, `iam:PassedToService`) ([#223](https://github.com/kgz/stackwrangler/issues/223))

### Data / compute

- DynamoDB index `aws:ResourceTag` inherits table tags ([#307](https://github.com/kgz/stackwrangler/issues/307))
- DynamoDB Transact/Batch IAM table-scoped policies ([#306](https://github.com/kgz/stackwrangler/issues/306))
- Lambda ECR image pull requires function-role `ecr:BatchGetImage` ([#219](https://github.com/kgz/stackwrangler/issues/219))

### IaC / platform

- CloudFormation resource ops run as caller or `RoleARN` through IAM ([#524](https://github.com/kgz/stackwrangler/issues/524); closes [#579](https://github.com/kgz/stackwrangler/issues/579))
- `stackwrangler sls --role-arn` deploy as the live principal ([#522](https://github.com/kgz/stackwrangler/issues/522))
- VPC Docker networks cleaned across `down`/`up` ([#479](https://github.com/kgz/stackwrangler/issues/479))

### Parity

- Local smokes for every Trust ticket; real-AWS harness `./smokes/parity/aws-parity-trust-v003.sh` (skips #479 LocalEmu-only; #233 needs a second account)

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.3
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.3 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

Optional thin host CLI (wraps the same `docker run`): [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.3/stackwrangler).

## v0.0.2 — Public (2026-11-07)

First public-ready cut: install without a git clone, stackwrangler rebrand, docs-site, and console/list depth on the hosting path.

### Install & platform

- Public Docker image path (`ghcr.io/kgz/stackwrangler`, cold-dir `install/stackwrangler`) — no monorepo checkout required ([#487](https://github.com/kgz/stackwrangler/issues/487))
- Rebrand awsbox → **stackwrangler** (CLI, compose, docs, design tokens) ([#305](https://github.com/kgz/stackwrangler/issues/305), [#421](https://github.com/kgz/stackwrangler/issues/421))
- Docs-site polish + GitHub Pages workflow ([#428](https://github.com/kgz/stackwrangler/issues/428))
- Linux docker CLI mount for LocalEmu VPC bridges (`STACKWRANGLER_DOCKER_CLI`)

### Identity / task roles

- ECS in-container task-role via `169.254.170.2` DNAT under compose ([#154](https://github.com/kgz/stackwrangler/issues/154))
- Bridge tasks on images **without** iptables still fetch creds via alpine netns sidecar ([#254](https://github.com/kgz/stackwrangler/issues/254))
- Lambda host maps only when the function has `VpcConfig` ([#187](https://github.com/kgz/stackwrangler/issues/187))

### Console (list / create where noted)

- CFN Create stack, update + change sets, StackSets chrome ([#93](https://github.com/kgz/stackwrangler/issues/93)–[#95](https://github.com/kgz/stackwrangler/issues/95))
- ECS/EC2 create + detail depth ([#146](https://github.com/kgz/stackwrangler/issues/146))
- RDS Create database (Postgres/MySQL) ([#145](https://github.com/kgz/stackwrangler/issues/145))
- API Gateway REST APIs list/detail ([#189](https://github.com/kgz/stackwrangler/issues/189))
- SQS, SNS, EventBridge, DynamoDB, Step Functions, Secrets, KMS, Kinesis lists ([#167](https://github.com/kgz/stackwrangler/issues/167)–[#178](https://github.com/kgz/stackwrangler/issues/178))
- Lambda **Deploy from zip**: styled `Upload .zip` control aligned with the name field (hotfix on `:v0.0.2` images)

### Fidelity / networking

- ECS same-host NLB VIP hairpin documented and smoked ([#181](https://github.com/kgz/stackwrangler/issues/181))

### Docs shots

- Console screenshots for RDS, REST APIs, SNS, SQS (+ interactions: RDS Create → SQL)

Create/detail depth Debts on list surfaces stay backlog (Accuracy). Aurora console/failover remains [#225](https://github.com/kgz/stackwrangler/issues/225).

### Install this cut

One `docker run … up` starts the **full account**: LocalEmu APIs, SeaweedFS S3, ECR registry, AWS profile `local` (CLI), and the **console web app** at <http://127.0.0.1:3000>. No separate console install. Prefer the version tag for this release; `:latest` tracks the newest cut.

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:v0.0.2
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.2 up
```

Then: open the console · `aws --profile local s3 ls` · LocalEmu on `:4566`.

Digest pin (immutable): `ghcr.io/kgz/stackwrangler@sha256:fc20e100bf1146355b0ef38b9ff094c75658049b0cc485268fcf34fe1e30d831`.

Optional thin host CLI (wraps the same `docker run`): [release asset `stackwrangler`](https://github.com/kgz/stackwrangler/releases/download/v0.0.2/stackwrangler).

Terraform tour of the v0.0.2 surfaces (SQS/SNS/Events/Kinesis/DynamoDB/Secrets/KMS/SFN/ECS/REST/RDS + Lambda/S3): [`examples/terraform/v002-tour/`](https://github.com/kgz/stackwrangler/tree/main/examples/terraform/v002-tour).

Full reference: [docker-install.md](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md) · [Getting started](/guide/getting-started)

## v0.0.1 — Baseline (2026-10-26)

First product cut (then named awsbox): API keys/usage plans, Transfer SSH keys + connectors, DynamoDB depth, EventBridge schedules, WAF/R53/ACM stubs, CodeDeploy, Serverless v3, REST Deny 403, VPC gateway endpoints.

See [v0.0.1 on GitHub](https://github.com/kgz/stackwrangler/releases/tag/v0.0.1).
