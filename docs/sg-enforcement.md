# Security groups

EC2, ECS `awsvpc` tasks, RDS instances, and VPC Lambdas on a VPC subnet enforce their security groups with iptables. A rule that names another security group allows the current members of that group and refuses everyone else. Changing a rule updates running workloads; they do not need to be recreated.

ELBv2 load balancers count LocalEmu’s address on the VPC bridge as a member of the LB’s security groups ([#768](https://github.com/kgz/stackwrangler/issues/768)), so a target rule that admits traffic from the ALB/NLB SG allows health checks and forwards the same way AWS does from LB ENIs. An SG with no load balancer (and no other members) still has an empty reference.

```bash
./smokes/networking/sg-enforcement-smoke.sh
./smokes/networking/ecs-awsvpc-no-iptables-sg-smoke.sh  # alpine/nginx awsvpc, no iptables, no default route (#282)
./smokes/networking/elbv2-sg-member-smoke.sh        # ALB SG → target (#768)
./smokes/networking/elbv2-nlb-client-ip-sg-smoke.sh # NLB client/proxy IP → target SG (#236)
```

After pulling, recreate LocalEmu so the patch is mounted:

```bash
./bin/stackwrangler up --force
```

Ingress and egress accept CIDRs, managed prefix lists, and security-group references. An empty prefix list or a security-group reference with no members does not become allow-all. ECS tasks with no `securityGroups` use the VPC default security group. RDS containers need `NET_ADMIN` so the same chains can be installed; Postgres images gain iptables on first start. VPC Lambda (and any workload image without iptables) programs `SG_IN` / `SG_OUT` through the alpine netns sidecar used for VPC routes — the runtime image is never apt/yum'd ([#237](https://github.com/kgz/awsl/issues/237), [#369](https://github.com/kgz/awsl/issues/369)). LocalEmu’s invoke path into the runtime is allowed past `SG_IN` (same idea as AWS not putting the Lambda service control plane through the ENI security group).

ECS task-role credentials stay reachable under a tight egress SG: `169.254.170.2` (and the post-DNAT LocalEmu creds port) are exempt from `SG_OUT`, matching AWS link-local behaviour. Injected `AWS_ENDPOINT_URL` traffic is accepted only when the task’s VPC has a VPC endpoint and the SG would allow HTTPS egress that would reach an interface ENI or gateway prefix list — without a matching endpoint the call is dropped ([#686](https://github.com/kgz/stackwrangler/issues/686); `./smokes/compute/ecs-sg-creds-endpoint-smoke.sh`).

Images without iptables that previously reached package mirrors via the default docker bridge can no longer install it on private awsvpc tasks ([#271](https://github.com/kgz/awsl/issues/271)). `sg_enforcement` programs `SG_IN` / `SG_OUT` through the `localemu/awsbox-rt` netns sidecar instead (never apk/apt into the workload; falls back to the sidecar if in-container apply fails) — covered by `./smokes/networking/ecs-awsvpc-no-iptables-sg-smoke.sh` ([#282](https://github.com/kgz/stackwrangler/issues/282)). NLB TCP with host DNAT preserves the client source into the target’s `SG_IN` so a rule that allows only that client (or, when DNAT is unavailable, the LocalEmu proxy `/32`) admits the NLB path while a direct peer is refused ([#236](https://github.com/kgz/awsl/issues/236)). Console editing stays with [#146](https://github.com/kgz/awsl/issues/146).
