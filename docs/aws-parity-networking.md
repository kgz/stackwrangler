# Real-AWS parity: NLB, Route 53 private zones, ECS on EC2

Dual-target parity checks for the full-flow networking surfaces [#302](https://github.com/kgz/stackwrangler/issues/302) deferred ([#980](https://github.com/kgz/stackwrangler/issues/980)). Each script runs the **same assertions** against LocalEmu (`local`) and real AWS (`real`), tears down in an `EXIT` trap, then runs a **leftover check** that fails the run loudly if anything tagged with the run id survives.

They are **not** in `free-ci`. They sit in the `low` tier with suite tag `paid-approval` (`requires_approval: true` in the catalog). A real run needs an explicit cost approval in the current turn (see [aws-cost-approval](../.cursor/rules/aws-cost-approval.mdc)) **and** `--approve-cost`.

```bash
# Local (LocalEmu :4566) — no cost
./smokes/parity/aws-parity-nlb-dataplane.sh
./smokes/parity/aws-parity-r53-private-zone.sh
./smokes/parity/aws-parity-ecs-ec2.sh
./bin/parity run --suite p302 --target local

# Real AWS — only after explicit approval; prints the cost/residual banner first
./bin/parity run --id r53-private-zone --target real --approve-cost
./bin/parity run --suite p302 --target real --approve-cost
```

Run standalone, a script delegates to `bin/parity run --id <id>` (default `--target local`). Setting `PARITY_TARGET=real` directly does not bypass the gate either. `parity_setup` refuses real unless `PARITY_COST_APPROVED=1`, which `bin/parity` exports only with `--approve-cost`. Real region: `AWSBOX_PARITY_REGION` (default `ap-southeast-2`).

## What each check asserts

| Script / id | Happy | Sad | Local vs real |
|---|---|---|---|
| `aws-parity-nlb-dataplane.sh` / `nlb-dataplane` | Instance target behind a TCP listener goes healthy; GET via the NLB returns the run marker | `deregister-targets` (delay 0) → listener stops serving the marker | Local: internal NLB, probed from inside LocalEmu on the VPC network. Real: internet-facing NLB (1 AZ), probed from the runner; target SG admits only the VPC CIDR + runner `/32` |
| `aws-parity-r53-private-zone.sh` / `r53-private-zone` | `PrivateZone=true` with VPC A; `ListHostedZonesByVPC` A lists it, B does not; A record UPSERT round-trips; associate B → listed; disassociate B → gone | Disassociate last VPC → `LastVPCAssociation`; delete non-empty zone → `HostedZoneNotEmpty` | Control plane on both. In-VPC DNS answers stay local-only ([r53-private-smoke.sh](../smokes/networking/r53-private-smoke.sh)) — real would need compute in the VPC |
| `aws-parity-ecs-ec2.sh` / `ecs-ec2` | Instance with `ECS_CLUSTER` user-data is the cluster's only container instance (`ec2InstanceId` matches); EC2 bridge service desired 1 → task RUNNING on it | `RunTask --launch-type FARGATE` with the EC2-only bridge task def → `InvalidParameterException` | Local adopts the instance on CreateService; real ECS agent registers it (ECS-optimized AL2023 AMI from SSM) |

## Cost (real AWS, ap-southeast-2 list prices)

| Check | Footprint | Est. per run | Residual after clean teardown | Worst case if teardown fails |
|---|---|---|---|---|
| `nlb-dataplane` | 1 VPC/subnet/IGW/RT, 1 SG, 1 internet-facing NLB (1 AZ, AWS-provided public IPv4 — **no EIP**), 1 TCP TG, 1 `t3.micro` (no public IP, 8 GiB gp3) | **≈ $0.02** (~20 min: NLB $0.0252/h + NLCU, t3.micro $0.0132/h, IPv4 $0.005/h); cap $0.10 | None. NLB ENIs can linger 1–5 min after delete (free) — VPC delete retries ≤5 min | ≈ **$1.10/day** (NLB + IPv4 + instance + EBS) until swept |
| `r53-private-zone` | 2 empty VPCs, 1 private hosted zone, ≤2 records | **$0** (zone deleted <12 h is not charged; no queries) | None (zone deleted in-run) | **$0.50/month** per leftover zone (monthly, not prorated) |
| `ecs-ec2` | 1 VPC/public subnet/IGW/RT, 1 SG (no ingress), 1 `t3.micro` ECS AMI (auto public IPv4 — **no EIP**, 30 GiB gp3), IAM role + instance profile, cluster/service/1 busybox task | **≈ $0.01** (~20 min: t3.micro, IPv4, gp3); cap $0.10 | None billable. `AWSServiceRoleForECS` may be created on first use and stays (free); task defs stay INACTIVE (free) | ≈ **$0.55/day** (instance + IPv4 + 30 GiB gp3) until swept |

The `ecs-ec2` sad path exposed a LocalEmu gap: RunTask `--launch-type FARGATE` on a bridge/host task def used to start a task. It now returns `InvalidParameterException` ("Task definition does not support launch_type FARGATE."), as AWS does.

No NAT gateway, no EIP, no KMS CMK in any script. `nlb-dataplane` and `ecs-ec2` snapshot `DescribeAddresses` before the run and fail if a new allocation exists afterwards.

### Needs higher budget approval (not scripted)

**ECS on EC2 + CodeDeploy blue/green** needs an LB, two target groups and two task sets per run, takes longer, and has more ways to fail teardown. It stays **local-only** ([ecs-ec2-smoke.sh](../smokes/compute/ecs-ec2-smoke.sh), [codedeploy-smoke.sh](../smokes/compute/codedeploy-smoke.sh)) until someone approves a higher per-run budget — [#995](https://github.com/kgz/stackwrangler/issues/995).

## Teardown and leftovers

- Every taggable resource gets `sw-parity-run=<run id>` and `sw-parity-check=<id>`. LB and target group names are derived from the run id.
- Teardown runs in the parity `EXIT` trap even when an assertion fails. On real it waits for NLB delete, standalone ECS task stop and instance termination. It then deletes the subnet, route table, IGW (detach + delete) and VPC in that order, each retried through ENI lag, because internet-facing NLB ENIs keep mapped public IPv4s for 1–5 min and block `DetachInternetGateway` (`parity_delete_vpc_stack`). Instances and NLB/TG are also looked up by run tag or name if an id was never captured.
- After teardown, `PARITY_LEFTOVER_CHECK` lists anything still present (instances, volumes, NLB/TG, cluster, IAM role/profile, VPC/IGW, hosted zone, new EIPs). If anything remains, the run fails with `LEFTOVER …` lines. Sweep by the printed IDs or by tag.
- A lookup that errors (expired creds, network, persistent throttling) counts as a failure, not as "clean". Each lookup goes through `parity_lookup`, which treats `*NotFound` / `NoSuchEntity` / `NoSuchHostedZone` as empty and retries throttling (4×5 s). Anything else prints `LOOKUP FAILED (<call>)` plus the run tag, and the run fails. If the EIP baseline lookup fails, the script stops before creating anything. Offline test: `./smokes/parity/lib/parity-common-selftest.sh` (also in `parity-free` CI).
- The `ecs-ec2` sad path matches the `InvalidParameterException` code only, not the message wording.
- `--keep` / `AWSBOX_PARITY_KEEP=1` skips both teardown and the leftover check. Never use it on real without a plan to delete by hand.

## Related

- Runner, tiers and catalog: [parity-suites.md](parity-suites.md)
- Local dataplane smokes: [elbv2.md](elbv2.md) · [r53-private.md](r53-private.md) · `smokes/compute/ecs-ec2-smoke.sh`
- v0.0.8 ALB/Fargate parity: [aws-parity-v008.md](aws-parity-v008.md)
