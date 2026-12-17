# Architecture map

A live map of your **local** account that finds networking mistakes for you. Open **Architecture** in the console (`http://localhost:3000/architecture`) and the graph draws itself from what is actually deployed — then flags the things that would break on real AWS.

![Architecture map with reachability findings](/assets/console/architecture-map.png)

## Auto-detected errors

No scan to run. Findings appear as badges on the nodes and a **Reachability risk** banner as soon as the topology loads:

| Finding | What it catches |
|---------|-----------------|
| **Target SG does not allow LB SG** | ALB / NLB targets whose security group never admits the load balancer |
| **Fake-public subnet** | A subnet that claims to be public but has no `0.0.0.0/0 → IGW` route, or an instance in it with no public IP |
| **Private egress NAT blackhole** | A private subnet with no default route, or a NAT gateway parked off an internet route |
| **Public NAT without Elastic IP** | A public NAT gateway that cannot reach the internet |
| **NLB self-connection** | Internal NLB with client IP preservation: a target that calls its own load balancer is dropped |
| **Cross-zone off, empty AZ** | Cross-zone load balancing off while an availability zone has no healthy targets |
| **Lambda in VPC without NAT or endpoint** | A VPC-attached Lambda whose subnets have no NAT route (an Internet gateway route does not help: Lambda ENIs never get public IPs) and no VPC endpoint for the S3 / SQS its role uses; the drawer lists the fix |
| **Lambda subnet too small** | A Lambda subnet of /28 or smaller, or with fewer free IPs than distinct subnet + security-group combinations. A heuristic: ENIs follow those combinations, not concurrency |

Each finding names the node, says why, and is severity-ranked. Filter to **Findings only** to see just the problem nodes.

## Trace Path

Turn on **Trace Path**, pick a source and a destination, and the map walks the route hop by hop — route tables, gateways, security groups, load balancers, target groups — and either shows the path or stops at the hop that blocks it with a reason such as `BLOCKED: target SG does not allow LB SG`.

A blocked hop says which kind of block it is: **network-blocked** (no path, or the name does not resolve — for example `BLOCKED: VPC DNS support off · service hostname does not resolve`) or **policy-blocked** (the network path is open and a bucket, queue or VPC endpoint policy denies the call — for example `BLOCKED: bucket policy denies s3:GetObject from vpc-… via the public endpoint [DenyNotFromVpce]`). Policy answers come from the LocalEmu IAM evaluator; anything the map cannot read or decide is reported as *not evaluated*, never as allowed.

## What the map shows

- VPCs, subnets, gateways, load balancers, target groups, ECS services, databases, queues and buckets, grouped by VPC and tier
- Attachments, routes, targets, task roles and **IAM Allow** edges (dimmed until you hover or click a node, or switch on **Full IAM edges**)
- A sidebar node tree for jumping around large accounts, and **Collapse stacks** to fold identical siblings into one `×N` node
- Topology is gathered server-side in one request (`GET /_awsl/topology`), with a browser fallback if that is unavailable

## Draft spec for agents

A draft of new resources and wiring can be handed to a coding agent as structured intent instead of HCL edits. The console serves it locally at `GET /api/draft/spec`: `current_baseline` (what exists), `draft_delta` (added resources, connections with suggested IAM actions, placement) and `guardrail_requirements` (encryption, no hairpin, least-privilege). It is empty when there is no draft, needs no real AWS, and generates no Terraform — the agent writes that. Schema and example: [docs/architecture-map-draft-spec.md](https://github.com/kgz/stackwrangler/blob/main/docs/architecture-map-draft-spec.md). The canvas Draft Mode that fills it is tracked in [#931](https://github.com/kgz/stackwrangler/issues/931).

## Honest limits

- Findings are **static checks over the local account's configuration**. The map does not send packets, and it is not AWS Reachability Analyzer.
- It reports what it can prove from resources that exist locally. Paths it cannot prove are listed under **Honesty gaps** instead of being guessed.
- Target-group health on LocalEmu is slow and often all-unhealthy; unhealthy-everywhere target groups fail open (as on AWS), so cross-zone findings need healthy targets to appear.
- Reachability findings follow AWS behaviour, but LocalEmu fidelity bounds what is visible. See [Fidelity](/guide/fidelity).

## Try it

```bash
./bin/stackwrangler up
./bin/architecture-map-seed.sh   # lab with intentional mistakes
./bin/stackwrangler console      # open /architecture
```
