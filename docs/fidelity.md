# Fidelity — settings & topology (planning)

Not v1 width. Companion to data-plane + authz in [vision.md](vision.md). Public summary: [docs-site/guide/fidelity.md](../docs-site/guide/fidelity.md).

## Intent

awsbox should eventually match AWS closely enough that **weird real-world failures** show up locally:

- Security group / NACL / route table edge cases  
- **Same-host / hairpin** traffic (e.g. two ECS tasks on one Docker host talking via a VIP/NAT/proxy — fails without correct hairpin / IP retention / conntrack behaviour)  
- Load balancer stickiness, idle timeouts, health-check quirks  
- IAM condition keys, session policies, resource policies that only bite under load  
- Retention, TTL, encryption defaults that differ from “what the docs imply”

Happy smokes prove bytes move. **Fidelity smokes** prove the *awkward* path matches AWS (or we document an honest gap + Debt).

## How we work this without boiling the ocean

1. **When you hit it in real AWS** → file `Debt: fidelity: …` with: expected AWS behaviour, local outcome, minimal repro.  
2. **Board** — backlog; do not block org-path data/authz tickets.  
3. **Parity scripts** (local vs real) are the preferred proof once a repro exists — same shape as CFN/IAM parity.  
4. **v1** may still use bridges/sidecars; fidelity tickets track when the bridge *lies*.

## Seed examples

| Gap | Why it matters | Status |
|-----|----------------|--------|
| ECS task↔task on same host via service VIP / NAT hairpin | Classic “works across AZs, fails same host” | Covered · matches AWS fail under `AWSBOX-ELBV2` DNAT · [ecs-hairpin.md](ecs-hairpin.md) · `./smokes/networking/ecs-hairpin-smoke.sh` · [#181](https://github.com/kgz/awsl/issues/181) |
| Private subnet route table (no default, peering, NAT, GW endpoints) | Workload cannot reach a public host / S3 until a route says so | Covered · `./smokes/networking/vpc-routing-smoke.sh` · `./smokes/networking/vpc-egress-smoke.sh` |
| Dual S3 brains | Wrong endpoint “succeeds” | Unified org path → LocalEmu · [s3-backends.md](s3-backends.md) · [#162](https://github.com/kgz/stackwrangler/issues/162) |
| ECS task-role via 169.254 DNAT under compose | In-container SDK path (awsvpc + bridge; sidecar when image lacks iptables) | Covered · `./smokes/compute/ecs-authz-smoke.sh` · `./smokes/compute/ecs-bridge-no-iptables-authz-smoke.sh` · [#154](https://github.com/kgz/stackwrangler/issues/154) · [#254](https://github.com/kgz/stackwrangler/issues/254) |
| NLB preserves client IP for the target security group | Target SG sees the caller (DNAT) or admits the LocalEmu proxy `/32` when DNAT is unavailable; direct peer refused | covered · `elbv2-nlb-client-ip-sg-smoke.sh` [#236](https://github.com/kgz/awsl/issues/236) |
| VPC Lambda security groups | Function traffic follows its groups via netns sidecar iptables | covered · `./smokes/networking/sg-enforcement-smoke.sh` · [#237](https://github.com/kgz/awsl/issues/237) |

Add rows as Debts land; keep this file short.

## NACL modelling in the architecture map

[#925](https://github.com/kgz/stackwrangler/issues/925): Trace Path and the passive audit read DescribeNetworkAcls **rules** (IPv4, first match by rule number) to catch the stateless return-leg trap (ephemeral ports 1024-65535). LocalEmu stores NACLs as metadata and does **not** enforce them on traffic, so a NACL that would drop the return leg in AWS still passes locally — the map is the only place it shows. Not evaluated: IPv6, ICMP type/code, same-subnet traffic, LB / Lambda / ENI legs. Details: [architecture-map-org.md](architecture-map-org.md#trace-path--local-reachability-921).
## VPC endpoint modelling in the architecture map

[#926](https://github.com/kgz/stackwrangler/issues/926): the passive audit and Trace Path read DescribeVpcEndpoints (`PrivateDnsEnabled`, endpoint SGs, `RouteTableIds`) plus the route tables to catch "works with NAT, dies without" — private DNS off, endpoint SG without inbound 443 from the caller, gateway endpoint not on the caller's route table. LocalEmu **enforces** gateway-endpoint routes and interface-endpoint private DNS (in-VPC workloads only) but **stores** endpoint security groups and endpoint policies without applying them, so an endpoint SG that would drop the call in AWS still passes locally — the map is the only place it shows. Not evaluated: endpoint policies, IAM / bucket policy, non-EC2 callers for the SG check, endpoint-specific DNS names. Details: [architecture-map-org.md](architecture-map-org.md#trace-path--local-reachability-921).

## Lambda-in-VPC modelling in the architecture map

[#927](https://github.com/kgz/stackwrangler/issues/927): the passive audit and Trace Path read ListFunctions `VpcConfig` plus the subnet route / size / free-IP facts and the DescribeVpcEndpoints graph to catch a VPC-attached Lambda with no NAT route and no endpoint for the AWS APIs it uses (an IGW route does not count — Lambda ENIs never get public IPs), and a Lambda subnet too small for its ENIs. LocalEmu **enforces** VPC function routing and security groups (netns sidecar) but has **no real ENIs**: subnet free-IP counts are stored, never consumed, so exhaustion cannot be reproduced locally and the capacity check is a heuristic (subnet size / stored free IPs vs distinct subnet + SG combinations; ENIs do not follow concurrency; concurrency is not read). Not evaluated: IAM / endpoint policies, endpoint-specific DNS names, services other than S3 / SQS (inferred from the role Allow), non-VPC functions. Details: [architecture-map-org.md](architecture-map-org.md#trace-path--local-reachability-921).

## VPC DNS flags and resource-policy deny in the architecture map

[#929](https://github.com/kgz/stackwrangler/issues/929): the map reads DescribeVpcAttribute (`enableDnsSupport`, `enableDnsHostnames`), endpoint policies, and bucket / queue policies, and asks the LocalEmu IAM evaluator (`iam:SimulateCustomPolicy`) whether a Deny hits the path the call takes (`aws:SourceVpc` / `aws:SourceVpce`). LocalEmu **stores** the DNS flags and endpoint policies without enforcing them, and fills `aws:SourceVpce` only for S3 / DynamoDB callers on a gateway-endpoint route — so the *network-blocked* (DNS) and *policy-blocked* (endpoint-policy / NAT-routed `StringNotEquals aws:SourceVpce`) outcomes AWS gives can succeed locally; the map is the only place they show. Not evaluated: caller principal, `aws:SourceIp` / `aws:VpcSourceIp`, IAM identity policy, custom DHCP DNS. Details: [architecture-map-org.md](architecture-map-org.md#trace-path--local-reachability-921).
