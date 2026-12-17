# Architecture map

A live map of your **local** account that finds networking mistakes for you. Open **Architecture** in the console (`http://127.0.0.1:3000/architecture`) and the graph draws itself from what is actually deployed — then flags the things that would break on real AWS.

![Architecture map with reachability findings](/assets/console/architecture-map.png)

## Auto-detected errors

No scan to run. Findings appear as badges on the nodes and a **Reachability risk** banner as soon as the topology loads:

![Reachability risk banner](/assets/console/architecture-map-reachability-banner.png)

| Finding | What it catches |
|---------|-----------------|
| **Target SG does not allow LB SG** | ALB / NLB targets whose security group never admits the load balancer |
| **Fake-public subnet** | A subnet that claims to be public but has no `0.0.0.0/0 → IGW` route, or an instance in it with no public IP |
| **Private egress NAT blackhole** | A private subnet with no default route, or a NAT gateway parked off an internet route |
| **Public NAT without Elastic IP** | A public NAT gateway that cannot reach the internet |
| **NLB self-connection** | Internal NLB with client IP preservation: a target that calls its own load balancer is dropped |
| **Cross-zone off, empty AZ** | Cross-zone load balancing off while an availability zone has no healthy targets |
| **NACL ephemeral return** *(next cut)* | Stateless NACL admits the forward port but denies ephemeral return (1024–65535) |
| **VPC endpoint traps** *(next cut)* | Private DNS off, endpoint SG closed on 443, or gateway endpoint missing from the caller route table |
| **Lambda in VPC · no egress** *(next cut)* | VPC function with no NAT route and no usable endpoint for the services its role needs |
| **VPC DNS / resource-policy deny** *(next cut)* | DNS support off (network-blocked) or an open path that a bucket / queue / endpoint policy still denies (policy-blocked) |

Each finding names the node, says why, and is severity-ranked. Filter to **Findings only** to see just the problem nodes. Click a badged node for the **Findings** drawer.

![Findings drawer on a badged node](/assets/console/architecture-map-findings-drawer.png)

## Trace Path

Turn on **Trace Path**, pick a source and a destination, and the map walks the route hop by hop — route tables, gateways, security groups, load balancers, target groups — and either shows the path or stops at the hop that blocks it.

The founding demo is the **NLB hairpin**: set A and B to the same registered target (`sw-trace-nlb-self`). The hop sheet ends on `BLOCKED: NLB preserve_client_ip loopback` with a **network-blocked** chip — the same class of bug that burns real AWS accounts when preserve client IP is on.

![NLB preserve_client_ip loopback](/assets/console/architecture-map-nlb-preserve-client-ip.png)

![Trace Path hairpin A=B](/assets/console/architecture-map-trace-path-hairpin.png)

SG mismatch and a clean path from the same lab:

![SG mismatch blocked hop](/assets/console/architecture-map-trace-path-sg-mismatch.png)

![Reachable green hops](/assets/console/architecture-map-trace-path-reachable.png)

NACL return-leg badges show up from DescribeNetworkAcls metadata even when LocalEmu does not enforce NACLs on packets:

![NACL ephemeral return finding](/assets/console/architecture-map-nacl-finding.png)

Blocked hops carry a cause chip: **network-blocked** (no path / no resolution / SG / NACL / hairpin) or **policy-blocked** (path open, a resource or endpoint policy says no). Details and fixtures: [Trace Path / reachability](/guide/interactions/architecture-map-trace-path).

## What the map shows

- VPCs, subnets, gateways, load balancers, target groups, ECS services, databases, queues and buckets, grouped by VPC and tier
- Attachments, routes, targets, task roles and **IAM Allow** edges (dimmed until you hover or click a node, or switch on **Full IAM edges**)
- A sidebar node tree for jumping around large accounts, and **Collapse stacks** to fold identical siblings into one `×N` node
- Topology is gathered server-side in one request (`GET /_awsl/topology`), with a browser fallback if that is unavailable

## Honest limits

- Findings are **static checks over the local account's configuration**. The map does not send packets, and it is not AWS Reachability Analyzer.
- It reports what it can prove from resources that exist locally. Paths it cannot prove are listed under **Honesty gaps** instead of being guessed.
- Target-group health on LocalEmu is slow and often all-unhealthy; unhealthy-everywhere target groups fail open (as on AWS), so cross-zone findings need healthy targets to appear.
- NACL / endpoint SG / endpoint policy / VPC DNS flags are often **metadata-only** on LocalEmu — the map and Trace Path are what surface them. See [Fidelity](/guide/fidelity).

## Try it

```bash
./bin/stackwrangler up
./bin/architecture-map-trace-path-seed.sh   # Trace Path / hairpin / SG / NAT lab
./bin/stackwrangler console                # open /architecture
# remove lab when done:
./bin/architecture-map-trace-path-seed.sh --down
```

Platform density (optional): `./bin/architecture-map-seed.sh`.
