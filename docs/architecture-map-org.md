# Architecture map — one-account platform topology (#389)

**Purpose:** fill a **single** awsbox / LocalEmu account with a realistic multi-tier control-plane shape so the honesty map has something true to draw — not 1000 AWS “tenants.”

## The shape (what we mean by “org scale”)

One AWS-shaped account. Traffic and apps look like a hosting / SaaS platform:

```
Internet
  → NLB / ALB
  → EC2 edge (Traefik / nginx; Puppet-managed)     public / DMZ
  → Lambda (webhooks / glue)
  → S3 (static, uploads, artefacts)
  → ECS microservices (several services, talk to each other)
  → several RDS (app, analytics, maybe shared)
  + SQS / roles / routes / TGs that prove the edges
```

“Lots of clients” is a **product** concern (app multi-tenancy inside those services). It is **not** “spin up thousands of tagged AWS resource trees.” The map’s job is still honesty: extra IAM Allows, orphan queues, missing SG proof — on this platform graph.

## Seeds

| Script | Role |
|--------|------|
| `./bin/architecture-map-seed.sh` | **Primary / live-shaped** — VPC, IGW, NLB+ALB, EC2 edge, Lambdas, S3, ECS mesh, SQS, several RDS, surprise IAM Allows |
| `./bin/architecture-map-classic-seed.sh` | **Classic HA diagram** — Users → R53 → ALB → ASG web (2 AZ) → ALB → ASG app → RDS Multi-AZ + S3 static. CloudFront not in LocalEmu `SERVICES` (honest gap; R53 aliases the web ALB). Classic ELB disabled → elbv2 ALBs |
| `./bin/architecture-map-org-seed.sh` | **UI stress (CRM)** — `t000N` IAM/S3/Lambda sprawl. Density for filters; not multi-VPC networking |
| `./bin/architecture-map-stress-seed.sh` | **Mega-org stress** — N VPCs × (internet ALB, border EC2 proxies, ECS services, IAM task roles w/ `Action:*`, Lambdas, SNS, SQS, S3, orphan DLQs). Layout / Query / fan-out torture. Gate: `AWSBOX_STRESS_I_MEAN_IT=1` when huge |

```bash
# realistic platform (preferred)
./bin/architecture-map-seed.sh

# optional NAT (can rattle a busy LocalEmu)
AWSBOX_ARCH_MAP_NAT=1 ./bin/architecture-map-seed.sh

# classic three-tier HA slide (VPC 10.0.0.0/16, Name=classic-3tier-*)
./bin/architecture-map-classic-seed.sh

# mega-org stress (defaults: 5 VPCs × dense mesh — already spicy)
./bin/architecture-map-stress-seed.sh

# smaller / larger
VPCS=2 ECS_SVCS=2 LAMBDAS=2 ./bin/architecture-map-stress-seed.sh
AWSBOX_STRESS_I_MEAN_IT=1 VPCS=12 ECS_SVCS=8 LAMBDAS=10 ./bin/architecture-map-stress-seed.sh
STRESS_RDS=1 VPCS=3 ./bin/architecture-map-stress-seed.sh   # opt-in RDS per VPC
```

## Classic three-tier (diagram seed)

Mirrors the public AWS HA slide (Users → R53 → CDN → S3 / VPC ELB → ASG web → ELB → ASG app → RDS Multi-AZ):

| Diagram | LocalEmu seed |
|---------|----------------|
| Route 53 | Public zone `classic-3tier.awsbox.test` — `www` → web ALB, `static` → S3 |
| CloudFront | **Gap** — not in `SERVICES`; do not invent a CDN node |
| Classic ELB | **elbv2 ALBs** (classic `elb` not enabled) |
| ASG web / app | 2 instances each across AZs; TG registration explicit (LocalEmu) |
| RDS Multi-AZ | `classic-3tier-db` with `--multi-az` |

Map kinds added for this shape: `route53`, `asg`, plus ALB→EC2 via `DescribeTargetHealth`.

## Honesty scenarios (still the point)

1. **Intended:** NLB/ALB → edge → services → one DB / queue.  
2. **Surprise:** task/role Allow that reaches more S3/RDS/SQS than the happy-path slide.  
3. **Orphans / gaps:** DLQ with no consumer; SG peer / resource policies still listed as gaps until mapped; CloudFront on the classic diagram.

## Map UX

- All proven joins drawn; select a node to highlight its flow.  
- Pan / zoom the canvas.  
- Tenant filter remains for leftovers from the old CRM seed — ignore for the platform seed.
- Optional detail layers (off by default): **ECS services**, **Target groups**, **Subnets** — when on, prefer ALB→TG→service/cluster hops over short-circuit edges ([#914](https://github.com/kgz/stackwrangler/issues/914)).

## Findings overlays (lab)

| Source | Status |
|--------|--------|
| IAM Allow fan-out + `Action:*` on seed task role | Live from topology |
| Topology gaps (orphan queue, SG/resource-policy TODOs) | Live |
| Prowler-shaped FAIL findings | Lab fixture — `testdata/architecture-map/prowler-findings.fixture.json` + `console/src/lib/prowlerFindingsFixture.ts` (internet-facing ALB, SG :80/0.0.0.0/0, privilege-escalation IAM, unencrypted SQS, RDS backup, log retention) |
| Parliament | Collector stub — Debt |
| Reachability / passive network audits | Always-on `source: reachability` — Trace Path detectors (hairpin / SG / cross-zone) + Lab-tag stubs (fake-public / Lambda VPC / DNS / gateway RTB). Collector: `architectureMapNetworkAudits.ts` · prove: `./bin/architecture-map-network-audits-smoke.sh` · [#930](https://github.com/kgz/stackwrangler/issues/930) |

## Data orchestration

Architecture map topology uses **TanStack Query** (`useAccountTopology`) for fetch dedupe, `staleTime`, and live `refetchInterval` — not Redux. Topology is emulator/server state; Redux stays out unless we need a real client UI store. Fan-out to LocalEmu is concurrency-capped (`mapPool` / `emuLimit`, max 4) so the browser’s ~6 connections per host do not stall.

## Latency budget (console APIs)

Interactive surfaces (architecture map topology fan-out and **future** console list/detail paths):

| Goal | Limit |
|------|-------|
| Ideal | **≤250ms** wall time |
| Hard | **≤500ms** — warn in console if exceeded |

LocalEmu itself answers in ~5–20ms; the budget is for **browser → topology IR**. Prefer **`GET /_awsl/topology`** (console Vite middleware assembles IR server-side against LocalEmu directly, higher concurrency) — `useAccountTopology` / `fetchAccountTopology` takes that first and falls back to browser `/aws-iam` fan-out. CLI dump: `./bin/architecture-map-topology-snapshot.sh`. Budget smoke: `./bin/architecture-map-topology-budget-smoke.sh` (≤250ms p50 / ≤500ms p95). Other mitigations: shared AWS SDK clients, `maxAttempts: 2`, parallel enrich, SQS name/URL-only on the map path, skip ELK when the visible graph fingerprint is unchanged.

## Sibling ×N stacks (#917)

Mega-org density (`…-bkt-1/2`, `…-q-1/2`, border `…-proxy-N`) crowds ELK when siblings share kind + parent + edge topology.

**Default:** collapse matching siblings into one card with an **×N** pill. Click the card to expand individuals (in **Trace Path** the click picks the card as A/B instead — it stands in for its siblings). **Collapse stacks** in the toolbar, or **Collapse ×N stack** in the sheet of an expanded member, folds them back. Findings on members **roll up** onto the stack badge. IAM roles / users never collapse; divergent Allow (or other) edge patterns keep siblings separate.

Logic: `console/src/lib/architectureMapCollapse.ts` · prove: `./bin/architecture-map-collapse-smoke.sh`. Stress seed names are the visual soak once LocalEmu is up.

## IAM Allow edges (default hide — #916)

Mega-org stress makes ~80% of the canvas yellow IAM Allow fan-out (task / chaos roles → every S3/SQS). That hurts blast-radius reading.

**Default:** draw IAM role nodes, alert badges, and compute→role **identity** links; **do not** draw Allow joins.

**Reveal:** hover or click a role or an Allow target to show **only that node’s** Allow edges. Toolbar toggle **Show all IAM edges** forces the full fan-out (screenshots / debugging).

Logic: `console/src/lib/architectureMapAllowEdges.ts` · prove: `./bin/architecture-map-allow-edges-smoke.sh`. Still valid against `./bin/architecture-map-stress-seed.sh` once LocalEmu is up — the seed is unchanged; the map stops painting the spaghetti until focus/toggle.

## Testing approach

1. **Seed honesty** — `./bin/architecture-map-seed.sh` then open `/architecture-map`; expect lambdas, S3 (LocalEmu + Seaweed), finding badges on ALB / task role / queues.
2. **Alert unit shape** — `summarizeAlerts()` in `nodeAlerts.ts` (pure; fixture + IAM heuristics). Run: `./bin/architecture-map-alerts-smoke.sh`.
3. **Allow hide-until-focus** — `./bin/architecture-map-allow-edges-smoke.sh` (#916); visual soak with stress seed + toggle off.
4. **ECS / TG / subnet layers** — optional toggles on Architecture map (`ECS services` / `Target groups` / `Subnets`). Pure hop preference: `./bin/architecture-map-ecs-tg-subnet-smoke.sh` (#914). Visual soak: seed + flip toggles on.
5. **Layout matrix** — headless ELK over synthetic platform / classic / org graphs (no LocalEmu). Asserts no node-box overlap beyond 1px, VPC hull contains in-VPC kids, position fingerprint stable across two polls (guards zoom flicker from re-layout). Wide AZ counts on platform (3) + classic (2). Applies sibling ×N collapse before ELK (org CRM twins). Run: `./bin/architecture-map-layout-matrix.sh` · [#912](https://github.com/kgz/stackwrangler/issues/912).
6. **Sidebar node tree** — VPC → layer grouping over the filtered visible set; expand-to-selection; `idInVisibleNodes` clears select/hover when a layer/tenant/findings filter hides the node. Run: `./bin/architecture-map-node-tree-smoke.sh` · [#920](https://github.com/kgz/stackwrangler/issues/920).
7. **Sibling ×N collapse** — pure heuristic (`architectureMapCollapse.ts`): same kind + VPC/tenant parent + edge pattern (stable name prefix in the key). IAM roles never stack; divergent Allow topology refuses collapse; findings roll up onto the card. Prove: `./bin/architecture-map-collapse-smoke.sh` · [#917](https://github.com/kgz/stackwrangler/issues/917). Visual soak: `./bin/architecture-map-stress-seed.sh` (`…-bkt-N`, `…-q-N`, `…-proxy-N`).
8. **Trace Path** — in-map reachability (not Network Insights). **Trace Path** primary action (A→B) beside Refresh — not a layer chip; click A then B (+ TCP/UDP port); deterministic BFS over attach/route/traffic; dim unrelated; green/red path; hop cards in the sheet. Labs: hairpin / NLB loopback / SG mismatch / cross-zone empty AZ / fake-public / private NAT blackhole via `./bin/architecture-map-trace-path-seed.sh` + fixtures. Prove: `./bin/architecture-map-trace-path-smoke.sh` · mock: `design/stackwrangler-console/screens/architecture-map-trace-path.html` · [#921](https://github.com/kgz/stackwrangler/issues/921)–[#924](https://github.com/kgz/stackwrangler/issues/924).
9. **Passive network audits pack** — always-on `reachability` badges (same Findings drawer / Findings only filter as Prowler). Reuses Trace Path detectors; Lab stubs for remaining depth tickets. Prove: `./bin/architecture-map-network-audits-smoke.sh` · [#930](https://github.com/kgz/stackwrangler/issues/930).
10. **StackMap node parity** (Debt) — run vendor StackMap against the same LocalEmu account; diff node kinds/ids; fail CI when ours drops a resource StackMap draws (or vice-versa with an allowlist for IGW/Internet we own) · [#911](https://github.com/kgz/stackwrangler/issues/911).

## Trace Path / local reachability (#921)

Path evaluation stays on the architecture canvas — same drawer pattern as Findings.

| Control | Behaviour |
|---------|-----------|
| **Trace Path** tool | Beside Refresh — **Enable / Disable Trace Path tool** (same chip chrome as layer toggles). On: clicks pick Source (A) then Destination (B). |
| Protocol / port | Optional TCP or UDP + port on the picker strip. |
| Hop walk | Deterministic BFS over proven `attach` / `route` / `traffic` edges (attach bidirectional). Reasons cite SG / route-NACL / LB-TG / ingress from graph metadata. |
| Canvas | Dim nodes off-path; light path edges green; blocked hop red badge + dashed edge. |
| Sheet | Hop cards (`ok` / `blocked`) with short reasons. |
| Hairpin / NLB loopback | Graph check `detectHairpinRisks` — same-host/same-ENI ALB return stamps `BLOCKED: ALB hairpin`; NLB + `preserve_client_ip` stamps `BLOCKED: NLB preserve_client_ip loopback`. Passive `reachability` badges (Findings only). Seed: `./bin/architecture-map-trace-path-seed.sh` · [#922](https://github.com/kgz/stackwrangler/issues/922). |
| ALB/target SG mismatch | `detectLbPathRisks` — target `SG ingress` must list the LB security group (not only `0.0.0.0/0` or a stale peer). Hop stamps `BLOCKED: target SG does not allow LB SG`. Fixture: `sgMismatchFixture()` · [#923](https://github.com/kgz/stackwrangler/issues/923). |
| Cross-zone empty AZ | Cross-zone off + LB AZ with no healthy targets → `BLOCKED: cross-zone off · empty AZ blackhole` on the path (and passive LB badge). Fixture: `crossZoneBlackholeFixture()` · [#923](https://github.com/kgz/stackwrangler/issues/923). |
| Fake-public subnet | Named/tagged public (or `MapPublicIpOnLaunch`) without `0.0.0.0/0 → IGW`, and/or instance with no public IP → `BLOCKED: fake-public subnet` / `BLOCKED: fake-public · no public IP`. Uses subnet `Default route` / `Named public` / `Public IP` meta. Fixture: `fakePublicSubnetFixture()` · [#924](https://github.com/kgz/stackwrangler/issues/924). |
| Private NAT blackhole | Private subnet with no NAT default route, or NAT attached to a subnet without IGW → `BLOCKED: private egress NAT blackhole`. Fixture: `natBlackholeFixture()` · [#924](https://github.com/kgz/stackwrangler/issues/924). |

Non-goals: separate reachability app; paid real-AWS Network Insights as the default path.

## Gap board (where we are)

| Gap | Disposition |
|-----|-------------|
| Poll race / zoom flicker | Fixed in #389 worktree (refresh generation + no overview zoom loop) |
| Lambda trust / Action:* seed / dual S3 buckets | Fixed in seed |
| Prowler lab scenarios | Fixture shipped (`./bin/architecture-map-alerts-smoke.sh`) |
| Console API ≤250ms / ≤500ms budget | Server snapshot `GET /_awsl/topology` + client fan-out fallback ([#913](https://github.com/kgz/stackwrangler/issues/913)); budget smoke asserts p50/p95 |
| ECS service / TG / subnet as first-class nodes | **Shipped** [#914](https://github.com/kgz/stackwrangler/issues/914) — optional toggles (off by default); `preferDetailedHops`; layout matrix denser platform fixture; `./bin/architecture-map-ecs-tg-subnet-smoke.sh` |
| Live Prowler/Parliament ingest | [#915](https://github.com/kgz/stackwrangler/issues/915) |
| StackMap parity harness | [#911](https://github.com/kgz/stackwrangler/issues/911) |
| Layout matrix (platform / classic / org) | Shipped — `./bin/architecture-map-layout-matrix.sh` ([#912](https://github.com/kgz/stackwrangler/issues/912)) |
| Server-side topology snapshot ≤250ms at scale | Shipped MVP — `GET /_awsl/topology` + CLI dump + budget smoke ([#913](https://github.com/kgz/stackwrangler/issues/913)); larger fixtures still watch p95 |
| Export / AI board IR | Needed by [#918](https://github.com/kgz/stackwrangler/issues/918) |
| Hide Allow fan-out until select/hover | **Shipped** [#916](https://github.com/kgz/stackwrangler/issues/916) — default hide; hover/click reveal; Show all IAM edges toggle |
| Collapse sibling ×N stacks | **Shipped** [#917](https://github.com/kgz/stackwrangler/issues/917) — `./bin/architecture-map-collapse-smoke.sh`; layout matrix applies collapse |
| Changes-only / baseline diff overlay | [#918](https://github.com/kgz/stackwrangler/issues/918) |
| BYO company baseline (not shipped prod) | [#919](https://github.com/kgz/stackwrangler/issues/919) |
| Extra scanners (Checkov / Access Analyzer) | Note on [#915](https://github.com/kgz/stackwrangler/issues/915) |
| “Ship real prod topology” as default seed | **Pushback** — BYO / private only ([#919](https://github.com/kgz/stackwrangler/issues/919)) |
| Sidebar node tree (click → canvas select) | **Shipped** [#920](https://github.com/kgz/stackwrangler/issues/920) — VPC → layer tree; click ↔ canvas selection; clears when filters hide node |
| Trace Path / local reachability mode (in-map) | **Shipped** [#921](https://github.com/kgz/stackwrangler/issues/921) — A→B launch beside Refresh; hop walk on topology; hairpin seed stub (`./bin/architecture-map-trace-path-seed.sh` + fixture) |
| ALB/NLB same-host hairpin + NLB client-IP loopback | **Shipped** [#922](https://github.com/kgz/stackwrangler/issues/922) — Trace Path blocked-hop badges + seed/fixtures + optional static findings |
| ALB/target SG mismatch + cross-zone empty AZ | **Shipped** [#923](https://github.com/kgz/stackwrangler/issues/923) — Trace Path hop blocks + passive badges; `sgMismatchFixture()` / `crossZoneBlackholeFixture()` + seed notes |
| Fake-public subnet + private NAT blackhole | **Shipped** [#924](https://github.com/kgz/stackwrangler/issues/924) — RTB/meta badges + Trace Path hops; `fakePublicSubnetFixture()` / `natBlackholeFixture()` + seed/stress hooks |
| SG vs NACL ephemeral-port trap | [#925](https://github.com/kgz/stackwrangler/issues/925) |
| VPC endpoints (private DNS / SG / gateway RTB) | [#926](https://github.com/kgz/stackwrangler/issues/926) |
| Lambda-in-VPC blackhole + ENI exhaustion | [#927](https://github.com/kgz/stackwrangler/issues/927) |
| Peering non-transitive / one-sided / overlapping CIDR | [#928](https://github.com/kgz/stackwrangler/issues/928) |
| VPC DNS flags + resource-policy deny hop | [#929](https://github.com/kgz/stackwrangler/issues/929) |
| Passive static network audits pack | **Shipped** [#930](https://github.com/kgz/stackwrangler/issues/930) — `source: reachability`; Trace Path detectors + Lab stubs; `./bin/architecture-map-network-audits-smoke.sh`; depth still on [#924](https://github.com/kgz/stackwrangler/issues/924)–[#929](https://github.com/kgz/stackwrangler/issues/929) |
| Layout polish (pass-through edges / sibling pitch) | **In progress** [#950](https://github.com/kgz/stackwrangler/issues/950) — circuit-board highways (`pickHorizontalHighway` / `pickVerticalHighway`) keep **long-allow** fan buses off card faces — local fans (ECS attach etc.) and tips join near their stubs at stub Y and may still cross a card face; ribbon fan + highlight; status-tall ELK heights. Prove: `./bin/architecture-map-ortho-smoke.sh`. **TDD:** failing assert first — do not iterate by eye alone. |
| Draft Mode canvas (add/wire before code) | [#931](https://github.com/kgz/stackwrangler/issues/931) |
| Draft intent JSON + `/api/draft/spec` for agents | [#932](https://github.com/kgz/stackwrangler/issues/932) |
| MCP/agent tools (draft + verify) | [#933](https://github.com/kgz/stackwrangler/issues/933) |
| Draft → live reconcile after apply | [#934](https://github.com/kgz/stackwrangler/issues/934) |
| Optional HCL snippet drawer (no AST rewrite) | [#935](https://github.com/kgz/stackwrangler/issues/935) |

## Topology & reachability (cut **v0.1.9** — polish before v1.0.0)

Pillar milestone **Topology & reachability** (#35). Product cut label **`v0.1.9`** (`docs/CURRENT_RELEASE`). Founding inspiration: ALB/ECS same-host hairpinning when Reachability Analyzer perms are gated. **Do not implement while another agent holds the stack** — tickets only until claimed.

- **Nav:** ~~sidebar tree~~ shipped [#920](https://github.com/kgz/stackwrangler/issues/920)
- **Active:** ~~Trace Path mode~~ shipped [#921](https://github.com/kgz/stackwrangler/issues/921); ~~ALB/NLB hairpin~~ shipped [#922](https://github.com/kgz/stackwrangler/issues/922); ~~ALB/target SG + cross-zone empty AZ~~ shipped [#923](https://github.com/kgz/stackwrangler/issues/923); ~~fake-public + NAT blackhole~~ shipped [#924](https://github.com/kgz/stackwrangler/issues/924); check children [#925](https://github.com/kgz/stackwrangler/issues/925)–[#929](https://github.com/kgz/stackwrangler/issues/929)
- **Passive:** ~~auto-badges pack~~ shipped [#930](https://github.com/kgz/stackwrangler/issues/930) (`reachability` collector; depth children [#925](https://github.com/kgz/stackwrangler/issues/925)–[#929](https://github.com/kgz/stackwrangler/issues/929))
- **Draft → agent TF (not UI HCL rewrite):** canvas Draft Mode [#931](https://github.com/kgz/stackwrangler/issues/931) → intent JSON/API [#932](https://github.com/kgz/stackwrangler/issues/932) → MCP/agent tools [#933](https://github.com/kgz/stackwrangler/issues/933) → draft↔live reconcile [#934](https://github.com/kgz/stackwrangler/issues/934); optional snippet drawer [#935](https://github.com/kgz/stackwrangler/issues/935)

## Parked feedback (do not implement yet)

External review notes (2026-12-01). Keep for roadmap; agents must not start these without an explicit ticket claim.

### Agree — high leverage after mega-org stress

1. ~~**IAM Allow edges off by default**~~ — done in [#916](https://github.com/kgz/stackwrangler/issues/916) (see **IAM Allow edges** above).
2. ~~**Sibling collapse (`×N`)**~~ — done in [#917](https://github.com/kgz/stackwrangler/issues/917) (see testing approach + collapse smoke).
3. **Changes-only / git-diff overlay** (baseline snapshot vs live) with `+ NEW` / `~ MODIFIED` badges — strong PR/onboarding wedge. Depends on a stable topology IR + baseline file, not a one-off UI hack.

### Agree — scanners

4. **IAM Access Analyzer–shaped checks on policy docs** (local, no live AWS) and optional **Checkov** on TF/CFN fit the existing `nodeAlerts` collector slots beside Prowler. Extend ingest Debt rather than a new chrome paradigm.

### Pushback

5. **Teaching environment for new people** — yes as intent; **no** as “ship real prod topology.” Paths: (a) BYO/private baseline import, (b) later a **built-in synthetic AWS tutorial** (guided org-shaped graph in-console — cool, parked). Public seeds stay synthetic (`arch-map`, `classic-3tier`, `mega-org`, CRM). See [#919](https://github.com/kgz/stackwrangler/issues/919).
6. **Do not bolt Redux on for topology** — TanStack Query already owns server/emulator reads; diff overlay is another query/cache key, not a global client store.

## Non-goals

- Literally N AWS accounts or 10k IAM users per “client.”  
- Pretending Puppet/Traefik run inside LocalEmu EC2 — instances are **tagged control-plane stand-ins** the map can place; runtime is whatever the emulator supports.
- Shipping anyone’s real production account shape as a default seed.
