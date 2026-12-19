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
| Reachability / passive network audits | Always-on `source: reachability` — only the Trace Path detectors over real Describe* facts (NLB self-connection, SG / cross-zone, subnet egress / NAT, NACL ephemeral return, VPC endpoint traps, Lambda in VPC). The old Lab-tag stubs (Lambda VPC / VPC DNS / gateway-endpoint RTB) were deleted: no topology data backed them. Collector: `architectureMapNetworkAudits.ts` · prove: `./bin/architecture-map-network-audits-smoke.sh` · [#930](https://github.com/kgz/stackwrangler/issues/930) |

## Data orchestration

Architecture map topology uses **TanStack Query** (`useAccountTopology`) for fetch dedupe, `staleTime`, and live `refetchInterval` — not Redux. Topology is emulator/server state; Redux stays out unless we need a real client UI store. Fan-out to LocalEmu is concurrency-capped (`mapPool` / `emuLimit`, max 4) so the browser’s ~6 connections per host do not stall.

## Latency budget (console APIs)

Interactive surfaces (architecture map topology fan-out and **future** console list/detail paths):

| Goal | Limit |
|------|-------|
| Ideal | **≤250ms** wall time |
| Hard | **≤500ms** — warn in console if exceeded |

LocalEmu itself answers in ~5–20ms; the budget is for **browser → topology IR**. Prefer **`GET /_awsl/topology`** (console Vite middleware assembles IR server-side against LocalEmu directly, higher concurrency) — `useAccountTopology` / `fetchAccountTopology` takes that first and falls back to browser `/aws-iam` fan-out. The server load has an overall deadline (`STACKWRANGLER_TOPOLOGY_TIMEOUT_MS`, default `10000`): a hung LocalEmu gets `502` instead of an open request. On timeout the hung run's `AbortController` aborts in-flight SDK calls, cancels queued `emuLimit` work without taking a slot, and leaves the single-flight slot, so the next request starts a fresh fan-out and recovers once LocalEmu answers (no console restart); at most one abandoned run is kept (≤2 fan-outs alive), and every server-side SDK client (including S3) also sets per-attempt bounds (connect 1.5s / request 4s, `maxAttempts: 2` → ~8.1s, sized under the 10s default deadline so stalled optional reads degrade to gaps) ([#977](https://github.com/kgz/stackwrangler/issues/977)). A deadline `502` carries a stable `code: "topology_timeout"` (+ `timeoutMs`); the browser treats that as proof LocalEmu is hung and fails fast with *LocalEmu unreachable* (server message included) — no second fan-out. For other snapshot failures (404 on `vite preview` / static builds, dev server unreachable, uncoded `5xx`, malformed body) the browser `/aws-iam` fallback runs. The whole browser load — the `/_awsl/topology` request itself plus any fallback — sits under one deadline, `VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS` (Vite build/dev env). When that is unset, `vite.config.ts` defaults it to `STACKWRANGLER_TOPOLOGY_TIMEOUT_MS`, so one env var sizes both server and browser; with neither set it is `10000` (note: Vite's `loadEnv` reads `console/.env*` too for the browser default, whereas the server snapshot middleware reads `process.env` only). A hung dev server therefore also ends in *LocalEmu unreachable*, and a TanStack Query cancel (unmount / Refresh) detaches that caller with a cancel `AbortError` and, once every joiner on the run has cancelled, aborts the in-flight request / fan-out and frees the single-flight slot (a signal-less joiner never gets the abort rejection). On timeout it aborts the whole fan-out (in-flight SDK calls + queued `emuLimit` work), frees the single-flight slot, and rejects with `TopologyUnreachableError`; the map shows the error banner **LocalEmu unreachable — topology load timed out after …ms** (toolbar meta *LocalEmu unreachable*) instead of a perpetual spinner. That error is not auto-retried by TanStack Query; the toolbar **Refresh** (or the next Live poll) starts a fresh fan-out ([#1000](https://github.com/kgz/stackwrangler/issues/1000)). CLI dump (`./bin/architecture-map-topology-snapshot.sh`) uses the same bounded loader. Every `./bin/architecture-map-*-smoke.sh` runs in CI (`web-build` → *console typecheck + build*, step *Architecture map smokes*). Budget smoke: `./bin/architecture-map-topology-budget-smoke.sh` (≤250ms p50 / ≤500ms p95). Other mitigations: shared AWS SDK clients, `maxAttempts: 2`, parallel enrich, SQS name/URL-only on the map path, skip ELK when the visible graph fingerprint is unchanged.

## Sibling ×N stacks (#917)

Mega-org density (`…-bkt-1/2`, `…-q-1/2`, border `…-proxy-N`) crowds ELK when siblings share kind + parent + edge topology.

**Default:** collapse matching siblings into one card with an **×N** pill. Click the card to expand individuals (in **Trace Path** the click picks the card as A/B instead — it stands in for its siblings). **Collapse stacks** in the toolbar, or **Collapse ×N stack** in the sheet of an expanded member, folds them back. Findings on members **roll up** onto the stack badge. IAM roles / users never collapse; divergent Allow (or other) edge patterns keep siblings separate.

Logic: `console/src/lib/architectureMapCollapse.ts` · prove: `./bin/architecture-map-collapse-smoke.sh`. Stress seed names are the visual soak once LocalEmu is up.

## IAM Allow edges (dimmed — #916)

Mega-org stress makes ~80% of the canvas yellow IAM Allow fan-out (task / chaos roles → every S3/SQS). That hurts blast-radius reading.

**Default:** every Allow edge is drawn, dimmed to 80%, so the structure stays readable without the fan-out dominating.

**Reveal:** hover or click a role or an Allow target to show that node's Allow edges at full strength. Toolbar toggle **Full IAM edges** draws the whole fan-out at full strength (screenshots / debugging).

Logic: `console/src/lib/architectureMapAllowEdges.ts` · prove: `./bin/architecture-map-allow-edges-smoke.sh`. Soak against `./bin/architecture-map-stress-seed.sh` once LocalEmu is up.

## Testing approach

1. **Seed honesty** — `./bin/architecture-map-seed.sh` then open `/architecture`; expect lambdas, S3 (LocalEmu + Seaweed), finding badges on ALB / task role / queues.
2. **Alert unit shape** — `summarizeAlerts()` in `nodeAlerts.ts` (pure; fixture + IAM heuristics). Run: `./bin/architecture-map-alerts-smoke.sh`.
3. **Allow dimming / focus** — `./bin/architecture-map-allow-edges-smoke.sh` (#916); visual soak with stress seed.
4. **ECS / TG / subnet layers** — optional toggles on Architecture map (`ECS services` / `Target groups` / `Subnets`). Pure hop preference: `./bin/architecture-map-ecs-tg-subnet-smoke.sh` (#914). Visual soak: seed + flip toggles on.
5. **Layout matrix** — headless ELK over synthetic platform / classic / org graphs (no LocalEmu). Asserts no node-box overlap beyond 1px, VPC hull contains in-VPC kids, position fingerprint stable across two polls (guards zoom flicker from re-layout). Wide AZ counts on platform (3) + classic (2). Applies sibling ×N collapse before ELK (org CRM twins). Run: `./bin/architecture-map-layout-matrix.sh` · [#912](https://github.com/kgz/stackwrangler/issues/912).
6. **Sidebar node tree** — VPC → layer grouping over the filtered visible set; expand-to-selection; `idInVisibleNodes` clears select/hover when a layer/tenant/findings filter hides the node. Run: `./bin/architecture-map-node-tree-smoke.sh` · [#920](https://github.com/kgz/stackwrangler/issues/920).
7. **Sibling ×N collapse** — pure heuristic (`architectureMapCollapse.ts`): same kind + VPC/tenant parent + edge pattern (stable name prefix in the key). IAM roles never stack; divergent Allow topology refuses collapse; findings roll up onto the card. Prove: `./bin/architecture-map-collapse-smoke.sh` · [#917](https://github.com/kgz/stackwrangler/issues/917). Visual soak: `./bin/architecture-map-stress-seed.sh` (`…-bkt-N`, `…-q-N`, `…-proxy-N`).
8. **Trace Path** — in-map reachability (not Network Insights). **Trace Path** primary action (A→B) beside Refresh — not a layer chip; click A then B (+ TCP/UDP port); valley-free BFS over attach/traffic edges; dim unrelated; green/red path; hop cards in the sheet. Hop reasons only claim checks that ran (destination SG ingress when real rules are known; otherwise "SG / NACL / port not evaluated"; NACL forward + return ephemeral legs when both subnets' rules are read, [#925](https://github.com/kgz/stackwrangler/issues/925)). Lab: `./bin/architecture-map-trace-path-seed.sh` (own VPC, `--down` removes it) + `testdata/architecture-map/trace-path-*.fixture.json`. Prove: `./bin/architecture-map-trace-path-smoke.sh` · `./bin/architecture-map-nacl-smoke.sh` · `./bin/architecture-map-vpce-smoke.sh` · `./bin/architecture-map-lambda-vpc-smoke.sh` · `./bin/architecture-map-topology-mapping-smoke.sh` · mock: `design/stackwrangler-console/screens/architecture-map-trace-path.html` · [#921](https://github.com/kgz/stackwrangler/issues/921)–[#924](https://github.com/kgz/stackwrangler/issues/924).
9. **Passive network audits pack** — always-on `reachability` badges (same Findings drawer / Findings only filter as Prowler). Reuses the Trace Path detectors only; clean topologies must raise zero alerts. Prove: `./bin/architecture-map-network-audits-smoke.sh` · [#930](https://github.com/kgz/stackwrangler/issues/930). Prowler fixture findings are off by default; `VITE_ARCH_MAP_PROWLER_SAMPLE=1` shows them labelled `Sample ·`.
10. **StackMap node parity** (Debt) — run vendor StackMap against the same LocalEmu account; diff node kinds/ids; fail CI when ours drops a resource StackMap draws (or vice-versa with an allowlist for IGW/Internet we own) · [#911](https://github.com/kgz/stackwrangler/issues/911).

## Trace Path / local reachability (#921)

Path evaluation stays on the architecture canvas — same drawer pattern as Findings.

| Control | Behaviour |
|---------|-----------|
| **Trace Path** tool | Beside Refresh — **Enable / Disable Trace Path tool** (same chip chrome as layer toggles). On: clicks pick Source (A) then Destination (B). |
| Protocol / port | Optional TCP or UDP + port on the picker strip. |
| Hop walk | Valley-free BFS over proven `attach` / `traffic` edges: a path may climb (instance → subnet → VPC) then descend, never climb again after descending. VPC-level `route` summary edges are not walked. Hop reasons state what was and was not evaluated. |
| Canvas | Dim nodes off-path; light path edges green; blocked hop red badge + dashed edge. |
| Sheet | Hop cards (`ok` / `blocked`) with short reasons. |
| NLB self-connection | AWS drops an NLB connection only when an instance target with client-IP preservation connects to its own NLB and the NLB picks that same target. `preserve_client_ip.enabled` and the target type are read from DescribeTargetGroupAttributes (instance targets default on, ip targets off, UDP/TCP_UDP always on). A different instance behind the NLB works. ALBs use their own ENIs, so an ALB peer is never blocked. Trace Path A=B on a registered target stamps `BLOCKED: NLB preserve_client_ip loopback`; a passive badge appears only when a traffic edge shows the instance calling the NLB. Lab: `./bin/architecture-map-trace-path-seed.sh` · [#922](https://github.com/kgz/stackwrangler/issues/922). |
| LB → target SG | `detectLbPathRisks` reads DescribeSecurityGroups ingress for the target on the traffic and health-check ports. A rule for the LB SG, `0.0.0.0/0`, or a CIDR covering the LB subnets on that port is not a mismatch; prefix lists and unread groups are skipped. Hop stamps `BLOCKED: target SG does not allow LB SG`. Fixtures: `trace-path-sg-crosszone.fixture.json` · [#923](https://github.com/kgz/stackwrangler/issues/923). |
| Cross-zone empty AZ | Effective cross-zone (ALB always on at the LB; NLB attribute `load_balancing.cross_zone.enabled`, default off; per-TG override) is off and an LB AZ has no healthy target → `BLOCKED: cross-zone off · empty AZ blackhole`. Unknown target AZ, unread attributes, or every target unhealthy (LB fails open) are skipped. Fixtures: `trace-path-sg-crosszone.fixture.json` · [#923](https://github.com/kgz/stackwrangler/issues/923). |
| Fake-public subnet | Subnet named / tagged public (or `MapPublicIpOnLaunch`) whose `0.0.0.0/0` route is not an IGW (a blackhole route counts as no route), and EC2 instances there with no public IP. Subnets with no described route table are skipped. Fixtures: `trace-path-fake-public-nat.fixture.json` · [#924](https://github.com/kgz/stackwrangler/issues/924). |
| NACL ephemeral-port trap | NACLs are stateless, SGs are not: a connection the forward NACLs admit still dies when the return leg is not allowed on **ephemeral ports 1024-65535**. Rules come from DescribeNetworkAcls (first match by rule number, IPv4 only) and sit on the subnet node (`reach.naclEntries`, drawer row "Network ACL"). **Trace Path:** for EC2 → EC2 across two subnets the destination hop evaluates the forward legs (source egress / destination ingress on the port) and the return legs (destination egress / source ingress on 1024-65535) from the instances' private IPs: `BLOCKED: NACL denies forward traffic`, `BLOCKED: NACL return leg · ephemeral ports denied on egress` or `… on ingress`. Only part of the range allowed (e.g. 32768-60999) stays reachable with the hop saying so. **Passive audit:** a subnet with compute whose NACL admits a service port (serving) or allows an outbound call (calling) but not the answer on ephemeral ports gets a `reachability.nacl_ephemeral_return` badge on the subnet and its first mapped compute (high when denied, medium when partial); allow-all rules and ephemeral-style ranges (≥16384 ports) count as return-traffic rules, not services. Same-subnet traffic, unread NACLs, a failed DescribeNetworkAcls (`gap-network-acls`) and rules only partly overlapping the peer CIDR are **not evaluated** — never flagged. Fixtures: `trace-path-nacl.fixture.json` · prove: `./bin/architecture-map-nacl-smoke.sh` · [#925](https://github.com/kgz/stackwrangler/issues/925). |
| VPC endpoint traps ("works with NAT, dies without") | Facts: DescribeVpcEndpoints (interface / gateway, `PrivateDnsEnabled`, endpoint SGs, `RouteTableIds`) on the VPC node (`reach.vpcEndpoints`, `reach.rtbBySubnet` = subnet → association else main table). Endpoints are grouped by service per subnet and flagged only when **none** serves the call (one working endpoint is enough — same rule as Trace Path; both kinds are judged for `s3`, so a gateway missing the route table and an S3 interface endpoint with private DNS off raise both; an endpoint whose state cannot be decided (private DNS off on a subnet that does not need it, `PrivateDnsEnabled` not reported) hides route / DNS findings but never a private-DNS-on endpoint's SG finding, which owns the default hostname; `com.amazonaws.vpce.<region>.vpce-svc-…` PrivateLink names are not AWS services and never judged; pending / deleted endpoints are ignored). Three passive audits on subnets that have compute mapped in (high when the subnet has no default route, medium when only a NAT carries it, quiet on an IGW / peered / unknown route): **private DNS off** — an AWS-service interface endpoint with `PrivateDnsEnabled=false` (`reachability.vpce_private_dns_off`; the regional hostname still resolves to the public IP; PrivateLink services are skipped); **gateway endpoint not on the route table** — S3 / DynamoDB endpoint whose `RouteTableIds` (or a route to its id) lacks the caller subnet's table (`reachability.vpce_gateway_rtb`); **endpoint SG** — EC2 caller with no inbound TCP/443 from its SG or `/32` / covering CIDR on an endpoint that resolves privately (`reachability.vpce_endpoint_sg`, always high — it dies even with a NAT; skipped when private DNS is off or a group was not described). Badges on the subnet and on the compute (SG: on the caller). **Trace Path:** compute → S3 bucket / SQS queue node has no topology edge, so it is judged on the caller's subnet: `BLOCKED: VPC endpoint private DNS off · …`, `BLOCKED: VPC endpoint SG denies the caller on TCP/443`, `BLOCKED: gateway endpoint not associated with the subnet route table`, `BLOCKED: no VPC endpoint and no default route to reach the service`; behind a NAT the hop stays reachable and says it goes through the NAT, not the endpoint; IAM / endpoint / bucket policy is never evaluated. Unread endpoints (`gap-vpc-endpoints`), unread route tables, unread endpoint SGs and callers without SG facts (non-EC2 compute) are **not evaluated** — never flagged. Fixtures: `trace-path-vpce.fixture.json` · prove: `./bin/architecture-map-vpce-smoke.sh` · [#926](https://github.com/kgz/stackwrangler/issues/926) |
| Private egress / NAT | A private subnet with compute needs some `0.0.0.0/0` route (NAT, TGW, ENI, instance, peering, egress-only IGW, vpce all count). A private NAT gateway is valid (no IGW route or EIP). A public NAT needs an IGW-routed subnet and an Elastic IP. [#924](https://github.com/kgz/stackwrangler/issues/924). |
| Lambda in a VPC | Facts: ListFunctions `VpcConfig` (`reach.lambdaVpc`: subnets, security groups), the subnet `Default route` / CIDR / `AvailableIpAddressCount` (meta `Free IPs`), and — via DescribeVpcEndpoints + route tables — the VPC node's `reach.vpcEndpoints` / `reach.rtbBySubnet` (same graph as the endpoint traps above). **No NAT, no endpoint** (`reachability.lambda_vpc_no_egress`): a function whose subnet has no default route **or only an IGW route** (Lambda ENIs never get public IPs, so an IGW route does not help; only a NAT route reaches the Internet) and no reachable endpoint for the services its role uses — high when the role's Allow statements name S3 / SQS and an endpoint is missing (gateway endpoint not on the subnet's route table, interface endpoint absent / private DNS off / endpoint SG without inbound 443 from the function's SG); medium when the role names no S3 / SQS and the VPC has no endpoints at all ("fine if it only talks to RDS"). With several subnets the function is flagged if any subnet has no path (Lambda uses any). PrivateLink / non-`com.amazonaws.<region>.<service>` endpoints are never AWS-service endpoints, so they do not count as "has endpoints". Subnets routed through a TGW / peering / ENI / instance, unread endpoints / route tables, and functions outside a VPC are **not evaluated**. **Subnet capacity** (heuristic, `reachability.lambda_vpc_subnet_small` medium / `reachability.lambda_vpc_subnet_exhausted` high): Lambda uses shared Hyperplane ENIs per distinct subnet + security-group combination, so the ENI count does **not** follow concurrency; the real limit is free IPs in the subnet. A subnet used by Lambda is flagged when it is /28 or smaller (≤ 11 usable IPs after AWS reserves 5) or when `AvailableIpAddressCount` is below the number of distinct subnet + SG combinations using it (equal still has one IP per combination, so it stays quiet). Concurrency and live ENI counts are not read. Drawer: each finding carries a **Fix:** line (add the endpoint / NAT route, grow the subnet). Badges on the function and the offending subnet. **Trace Path:** Lambda → S3 bucket / SQS queue node has no topology edge, so it is judged on the function's subnets: `BLOCKED: Lambda in VPC · no NAT route and no VPC endpoint for the service`; behind a NAT or a working endpoint the hop stays reachable and names how; IAM / endpoint / resource policy is never evaluated. Which services the function calls is inferred from the role's S3 / SQS Allow statements only (Secrets Manager / ECR / STS have no map node and no Allow parse). Fixtures: `trace-path-lambda-vpc.fixture.json` · prove: `./bin/architecture-map-lambda-vpc-smoke.sh` · [#927](https://github.com/kgz/stackwrangler/issues/927) |

**Lambda-in-VPC fidelity limits** ([#927](https://github.com/kgz/stackwrangler/issues/927)): LocalEmu stores `VpcConfig` and applies it — a VPC function joins `localemu-vpc-<id>` and gets subnet route filters plus security-group rules through a netns sidecar, so a private VPC function with no `0.0.0.0/0` route cannot reach a public host and gateway-endpoint routes work (`vpc-egress-smoke.sh`, [lambda-vpc.md](lambda-vpc.md)). What it does **not** model: real ENIs, so there is no subnet IP accounting — `AvailableIpAddressCount` is whatever moto stores and never drops when functions attach, which means the capacity check only fires locally from a small CIDR (or a stored count) and never from real exhaustion; Hyperplane ENI sharing; the AWS rule that an IGW route gives a Lambda ENI no Internet (not verified locally). Not read by the map: reserved / provisioned concurrency, live ENIs, VPC-attached functions' real API usage (inferred from the role's S3 / SQS Allow statements). Follow-ups: more AWS APIs + reserved concurrency [#968](https://github.com/kgz/stackwrangler/issues/968) · draw VPC Lambdas inside their VPC with subnet edges [#969](https://github.com/kgz/stackwrangler/issues/969). Also listed in [fidelity.md](fidelity.md#lambda-in-vpc-modelling-in-the-architecture-map).

**NACL fidelity limits** ([#925](https://github.com/kgz/stackwrangler/issues/925)): the map reads NACL **rules** as metadata. LocalEmu does not enforce NACLs on traffic, so a trapped path still works locally — the map and Trace Path are what surface it (LocalEmu is moto-backed: new subnets are associated with the VPC default NACL, `Protocol` comes back as supplied — `tcp` or `6` — and a `0-0` port range is dropped from the response and reads as all ports). Not modelled: IPv6 rules, ICMP type/code, NACL association via the VPC default when DescribeNetworkAcls omits an association (the subnet is skipped), non-instance endpoints (LB / Lambda / ENI legs), and a client OS's real ephemeral range (the audit uses AWS's 1024-65535 guidance; a narrower range is a medium "partial" finding, not a block). Also listed in [fidelity.md](fidelity.md#nacl-modelling-in-the-architecture-map).

**VPC endpoint fidelity limits** ([#926](https://github.com/kgz/stackwrangler/issues/926)): LocalEmu is moto-backed, so CreateVpcEndpoint / DescribeVpcEndpoints store `PrivateDnsEnabled`, `Groups`, `RouteTableIds` and `SubnetIds`. What it **enforces**: a gateway endpoint adds a route to its tables and the Docker proxy gives private-network workloads a path to LocalEmu (`vpc-routing-smoke.sh`, `vpc-egress-smoke.sh`); an interface endpoint with `PrivateDnsEnabled` answers the regional service hostnames in-VPC with the proxy IP, and with it off they are not answered ([vpce-private-dns-smoke.sh](../smokes/networking/vpce-private-dns-smoke.sh)). What it **only stores**: the endpoint security group is not applied to traffic and endpoint policies are not evaluated, so a caller the endpoint SG would drop in AWS still connects locally — the map is the only place that shows it. Not modelled: endpoint policies, IPv6 / dual-stack DNS, cross-account PrivateLink acceptance, non-instance callers for the SG check (ECS task ENIs, Lambda), a caller using the endpoint-specific DNS name (the private-DNS-off finding assumes the regional hostname). Also listed in [fidelity.md](fidelity.md#vpc-endpoint-modelling-in-the-architecture-map).
| VPC DNS flags + resource-policy deny ("path open, policy says no") | Facts: DescribeVpcAttribute `enableDnsSupport` / `enableDnsHostnames` per VPC (`reach.dnsSupport` / `dnsHostnames`), DescribeVpcEndpoints incl. the endpoint `PolicyDocument` (carried on the [#926](https://github.com/kgz/stackwrangler/issues/926) endpoint facts, `reach.vpcEndpoints[].policyDocument`; PrivateLink `com.amazonaws.vpce.<region>.vpce-svc-…` names are never an AWS service), GetBucketPolicy / `GetQueueAttributes Policy` per bucket / queue. **Passive (VPC DNS):** `reachability.vpc_dns_support_off` (high — compute in a VPC whose resolver is off) and `reachability.vpc_dns_hostnames_off` (medium — only when something needs the private name: an AWS-service interface endpoint with private DNS, or RDS; ELB names are public DNS and are not counted); badge on the VPC and on the first dependent. Unread flags, healthy VPCs and VPCs nothing depends on stay quiet. **Trace Path:** compute → S3 bucket / SQS queue has no topology edge, so it is judged on the caller's subnet: a *network leg* first — DNS support, then the [#926](https://github.com/kgz/stackwrangler/issues/926) endpoint / route verdict (gateway endpoint on the subnet route table, else a private-DNS interface endpoint whose name resolves — an interface endpoint is skipped when `enableDnsHostnames` is off — else the default route; `BLOCKED: VPC DNS support off · service hostname does not resolve` lands on the VPC hop, the #926 reasons such as `BLOCKED: no VPC endpoint and no default route to reach the service` on the service hop) — and, only when the network leg succeeded and the policies were read, a fourth *policy* hop on the bucket / queue. The path decides the request context (`aws:SourceVpc` + `aws:SourceVpce` through an endpoint; neither on the public path). The policy answer is the **LocalEmu IAM evaluator** (`iam:SimulateCustomPolicy` with `ResourcePolicy` and context entries — the same matchers as enforcement; the map has no policy engine of its own) for a representative call (`s3:GetObject`, `sqs:SendMessage`): bucket / queue policy explicit Deny → `BLOCKED: bucket policy denies s3:GetObject from <vpc> via <vpce \| the public endpoint> [Sid]` (`queue policy …`); endpoint policy with no matching Allow / an explicit Deny → `BLOCKED: VPC endpoint policy denies …`. Each blocked hop carries a cause: **`network-blocked`** (no path / no resolution — also the generic no-route hop) or **`policy-blocked`** (path open, a policy says no); the drawer chip, the strip text and the hop card say which. Keys that cannot be known (`aws:SourceIp` on the public path, `aws:VpcSourceIp`) are reported by the evaluator as missing and the hop says *not decidable* — never a guess. Unread policy / endpoints / DNS flags, or an evaluator failure, are **not evaluated** (`gap-policy-reads`, `gap-policy-endpoints`, `gap-vpc-dns`, `gap-policy-eval`) and never read as allow or deny. IAM identity policy is never evaluated. Fixtures: `trace-path-policy-deny.fixture.json` · prove: `./bin/architecture-map-policy-deny-smoke.sh` · [#929](https://github.com/kgz/stackwrangler/issues/929) |

**VPC DNS / resource-policy fidelity limits** ([#929](https://github.com/kgz/stackwrangler/issues/929)): LocalEmu stores `enableDnsSupport` / `enableDnsHostnames` and the endpoint `PolicyDocument` but **does not enforce** either (no smoke here proves the flags or endpoint policies change behaviour), so a call that AWS would fail on DNS or on the endpoint policy still works locally — the map is the only place that shows it. S3 bucket policies are loaded by the IAM enforcer and `aws:SourceVpce` is only filled for S3 / DynamoDB callers on a gateway-endpoint route (not SQS); whether a queue-policy Deny is enforced on a direct SQS call is not proven by any smoke here. A `StringNotEquals aws:SourceVpce` Deny that AWS applies to a NAT-routed caller is therefore not reliably applied locally. The evaluator treats a missing context key as "condition not met" even for negated operators while AWS treats it as met, so the map sends AWS-absent VPC keys as a placeholder (`(absent)`) — a `Null` condition on those keys is therefore mis-read. Not modelled: the caller principal (Deny statements naming a specific principal are not matched — the call is judged as an anonymous principal), `aws:SourceIp` / `aws:VpcSourceIp` (reported *not decidable*), actions other than the representative one, custom DHCP DNS servers (`enableDnsSupport` off is reported as unresolvable), prefix-list based S3 routing, S3 interface endpoints, cross-account resource policies. Also listed in [fidelity.md](fidelity.md#vpc-dns-flags-and-resource-policy-deny-in-the-architecture-map).

Non-goals: separate reachability app; paid real-AWS Network Insights as the default path.

**Emulator gaps seen on the lab** (the map reports what LocalEmu describes):

- `describe-target-health` probes unreachable lab hosts for tens of seconds; the map's 100 ms health budget gives up, so SG / cross-zone findings that need target AZ and state do not appear live until targets answer. They are proven by fixtures and `architecture-map-topology-mapping-smoke.sh`.
- Every instance gets a public IP, so the "no public IP" finding cannot fire live.
- Older stacks created before the default-VPC IGW patch keep a default VPC with no IGW route until restarted; the patch repairs them on start.
- `replace-route` drops the target; the seed deletes and re-creates routes instead.
- The emulator ignores tag filters on `describe-nat-gateways`; deleted NATs linger in `deleted` state.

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
| Hide Allow fan-out until select/hover | **Shipped** [#916](https://github.com/kgz/stackwrangler/issues/916) — dimmed always; hover/click focus; Full IAM edges toggle |
| Collapse sibling ×N stacks | **Shipped** [#917](https://github.com/kgz/stackwrangler/issues/917) — `./bin/architecture-map-collapse-smoke.sh`; layout matrix applies collapse |
| Changes-only / baseline diff overlay | [#918](https://github.com/kgz/stackwrangler/issues/918) |
| BYO company baseline (not shipped prod) | [#919](https://github.com/kgz/stackwrangler/issues/919) |
| Extra scanners (Checkov / Access Analyzer) | Note on [#915](https://github.com/kgz/stackwrangler/issues/915) |
| “Ship real prod topology” as default seed | **Pushback** — BYO / private only ([#919](https://github.com/kgz/stackwrangler/issues/919)) |
| Sidebar node tree (click → canvas select) | **Shipped** [#920](https://github.com/kgz/stackwrangler/issues/920) — VPC → layer tree; click ↔ canvas selection; clears when filters hide node |
| Trace Path / local reachability mode (in-map) | **Shipped** [#921](https://github.com/kgz/stackwrangler/issues/921) — A→B launch beside Refresh; hop walk on topology; lab seed `./bin/architecture-map-trace-path-seed.sh` (own VPC, `--down`) |
| NLB self-connection | **Shipped** [#922](https://github.com/kgz/stackwrangler/issues/922) — Trace Path blocked hop for a registered target calling its own NLB (real `preserve_client_ip` attribute); passive badge only with a confirmed caller edge |
| ALB/target SG mismatch + cross-zone empty AZ | **Shipped** [#923](https://github.com/kgz/stackwrangler/issues/923) — SG ingress, LB attributes and target AZ read from Describe*; fixtures + mapping check |
| Fake-public subnet + private egress / NAT | **Shipped** [#924](https://github.com/kgz/stackwrangler/issues/924) — route tables / NAT gateways read from Describe*; fixtures + mapping check |
| SG vs NACL ephemeral-port trap | **Shipped** [#925](https://github.com/kgz/stackwrangler/issues/925) — DescribeNetworkAcls rules on subnets; Trace Path forward + return-leg hop and passive `reachability.nacl_ephemeral_return` badge; fixtures + `./bin/architecture-map-nacl-smoke.sh`; LocalEmu does not enforce NACLs (rules read only) |
| VPC endpoints (private DNS / SG / gateway RTB) | **Shipped** [#926](https://github.com/kgz/stackwrangler/issues/926) — DescribeVpcEndpoints + route tables on the VPC node; passive `reachability.vpce_*` badges and a Trace Path compute → S3 / SQS hop; fixtures + `./bin/architecture-map-vpce-smoke.sh`; LocalEmu stores endpoint SGs but does not enforce them |
| Lambda-in-VPC blackhole + ENI exhaustion | **Shipped** [#927](https://github.com/kgz/stackwrangler/issues/927) — `VpcConfig` + subnet / route-table / endpoint graph; passive `reachability.lambda_vpc_*` badges with drawer remediation and a Trace Path Lambda → S3 / SQS hop; fixtures + `./bin/architecture-map-lambda-vpc-smoke.sh`; capacity check is a subnet-size / free-IP heuristic (ENIs follow subnet + SG combinations, not concurrency); LocalEmu has no ENIs |
| Peering non-transitive / one-sided / overlapping CIDR | [#928](https://github.com/kgz/stackwrangler/issues/928) |
| VPC DNS flags + resource-policy deny hop | **Shipped** [#929](https://github.com/kgz/stackwrangler/issues/929) — DescribeVpcAttribute / endpoint policies / bucket + queue policies on the map; passive `reachability.vpc_dns_*` badges; Trace Path network-blocked vs policy-blocked hops judged by the LocalEmu IAM evaluator; fixtures + `./bin/architecture-map-policy-deny-smoke.sh`; LocalEmu stores DNS flags and endpoint policies but does not enforce them |
| Passive static network audits pack | **Shipped** [#930](https://github.com/kgz/stackwrangler/issues/930) — `source: reachability`; Trace Path detectors only (stubs removed); `./bin/architecture-map-network-audits-smoke.sh`; depth still on [#925](https://github.com/kgz/stackwrangler/issues/925)–[#929](https://github.com/kgz/stackwrangler/issues/929) |
| Layout polish (pass-through edges / sibling pitch) | **In progress** [#950](https://github.com/kgz/stackwrangler/issues/950) — circuit-board highways (`pickHorizontalHighway` / `pickVerticalHighway`) keep **long-allow** fan buses off card faces — local fans (ECS attach etc.) and tips join near their stubs at stub Y and may still cross a card face; ribbon fan + highlight; status-tall ELK heights. Prove: `./bin/architecture-map-ortho-smoke.sh`. **TDD:** failing assert first — do not iterate by eye alone. |
| Draft Mode canvas (add/wire before code) | [#931](https://github.com/kgz/stackwrangler/issues/931) |
| Draft intent JSON + `/api/draft/spec` for agents | **Shipped** [#932](https://github.com/kgz/stackwrangler/issues/932) — `GET/PUT/DELETE /api/draft/spec`, JSON Schema, `./bin/architecture-map-draft-spec-smoke.sh`; canvas push waits on [#931](https://github.com/kgz/stackwrangler/issues/931). See [architecture-map-draft-spec.md](architecture-map-draft-spec.md) |
| MCP/agent tools (draft + verify) | [#933](https://github.com/kgz/stackwrangler/issues/933) |
| Draft → live reconcile after apply | [#934](https://github.com/kgz/stackwrangler/issues/934) |
| Optional HCL snippet drawer (no AST rewrite) | [#935](https://github.com/kgz/stackwrangler/issues/935) |

## Topology & reachability (cut **v0.1.9** — polish before v1.0.0)

Pillar milestone **Topology & reachability** (#35). Product cut label **`v0.1.9`** (`docs/CURRENT_RELEASE`). Founding inspiration: ALB/ECS same-host hairpinning when Reachability Analyzer perms are gated.

- **Nav:** ~~sidebar tree~~ shipped [#920](https://github.com/kgz/stackwrangler/issues/920)
- **Active:** ~~Trace Path mode~~ shipped [#921](https://github.com/kgz/stackwrangler/issues/921); ~~NLB self-connection~~ shipped [#922](https://github.com/kgz/stackwrangler/issues/922); ~~ALB/target SG + cross-zone empty AZ~~ shipped [#923](https://github.com/kgz/stackwrangler/issues/923); ~~fake-public + NAT blackhole~~ shipped [#924](https://github.com/kgz/stackwrangler/issues/924); ~~SG vs NACL ephemeral~~ shipped [#925](https://github.com/kgz/stackwrangler/issues/925); check children [#926](https://github.com/kgz/stackwrangler/issues/926)–[#929](https://github.com/kgz/stackwrangler/issues/929)
- **Passive:** ~~auto-badges pack~~ shipped [#930](https://github.com/kgz/stackwrangler/issues/930) (`reachability` collector; depth children [#925](https://github.com/kgz/stackwrangler/issues/925)–[#929](https://github.com/kgz/stackwrangler/issues/929))
- **Draft → agent TF (not UI HCL rewrite):** canvas Draft Mode [#931](https://github.com/kgz/stackwrangler/issues/931) → ~~intent JSON/API~~ shipped [#932](https://github.com/kgz/stackwrangler/issues/932) ([spec](architecture-map-draft-spec.md)) → MCP/agent tools [#933](https://github.com/kgz/stackwrangler/issues/933) → draft↔live reconcile [#934](https://github.com/kgz/stackwrangler/issues/934); optional snippet drawer [#935](https://github.com/kgz/stackwrangler/issues/935)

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
