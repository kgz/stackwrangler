# ELBv2 data plane

LocalEmu `elbv2` on `:4566` (`SERVICES` includes `elbv2`). Listeners are real sockets inside the LocalEmu container, not API stubs. Patches: `localemu-patches/elbv2_*.py` (#203). API Gateway VPC_LINK uses the same path (#267).

```bash
./bin/stackwrangler up --force    # remounts localemu-patches/elbv2_*.py
AWSBOX_ELBV2_E2E=1 ./bin/e2e.sh  # runs elbv2-smoke in e2e (off by default, #299)
./smokes/networking/elbv2-smoke.sh           # NLB/ALB forward, client IP, health, DNS, authz
./smokes/networking/elbv2-host-override-register-smoke.sh  # RegisterTargets keeps host_override (#603)
./smokes/networking/elbv2-sg-member-smoke.sh  # ALB SG membership → target health (#768)
./smokes/networking/elbv2-nlb-client-ip-sg-smoke.sh  # NLB client/proxy IP at target SG (#236)
./smokes/networking/elbv2-persist-restart-smoke.sh  # PERSISTENCE restart keeps LB/listener/rule/TG + ACM cert (#770, #809)
./smokes/networking/elbv2-nonforward-default-smoke.sh  # fixed-response/redirect default still listens (#767)
./smokes/networking/elbv2-rule-transforms-smoke.sh  # url-rewrite / host-header-rewrite Transforms (#766, #816)
./smokes/apigw/apigw-nlb-ecs-smoke.sh   # VPC_LINK → internal NLB → ECS ip target
```

Profile `local` (from `./bin/stackwrangler up --force`) sends `elbv2` to the LocalEmu endpoint.

## What works

| Surface | Behaviour |
|---------|-----------|
| NLB TCP | Binds the listener port. Instance targets use the container address on the VPC bridge, not `127.0.0.1`. ECS bridge host ports set `Target.host_override` to `host.docker.internal` so health and forward dial the published host port (#247). IP targets use the registered address (join the LB VPC so LocalEmu can reach them). |
| NLB client IP | Host chain `AWSBOX-ELBV2` DNATs to healthy targets so `accept()` sees the caller. A userspace proxy is the fallback if that chain cannot be installed. |
| NLB TLS | Terminates with the ACM certificate attached to the listener (falls back to LocalEmu’s default when none is set) and forwards bytes. Create-time presentation is [#242](https://github.com/kgz/awsl/issues/242). Default-cert changes via `ModifyListener` (or first-default `AddListenerCertificates` on a cert-less listener) reload live handshake material ([#594](https://github.com/kgz/awsl/issues/594)); secondary Add is SNI-only and does not flip the default. |
| NLB TLS | Forwards bytes after TLS terminate. Create-time ACM keypair presentation is [#242](https://github.com/kgz/awsl/issues/242) (PR #592). Default-cert changes via `ModifyListener` (or first-default `AddListenerCertificates` on a cert-less listener) reload live handshake material ([#594](https://github.com/kgz/awsl/issues/594)); secondary Add is SNI-only and does not flip the default. `RemoveListenerCertificates` reloads when the default changes or is cleared ([#628](https://github.com/kgz/awsl/issues/628)); secondary Remove does not flip the handshake. |
| ALB HTTP | Default action plus host-header and path-pattern rules. The client `Host` is forwarded. A non-forward default (`fixed-response` / `redirect`) still binds the listener port; unmatched requests get that action, and `ModifyListener` can swap the default without rebinding ([#767](https://github.com/kgz/stackwrangler/issues/767)). Listener-rule `Transforms` (`url-rewrite`, `host-header-rewrite`) round-trip on Create/Modify/Describe and rewrite path/`Host` after the rule matches, before the action (forward, redirect, fixed-response — redirect `#{path}` / `#{host}` see the rewrite); `ResetTransforms` clears them ([#766](https://github.com/kgz/stackwrangler/issues/766), [#816](https://github.com/kgz/stackwrangler/issues/816)). |
| ALB HTTPS | Terminates with the ACM certificate on the listener (LocalEmu default when none). `ModifyListener` / first-default `AddListenerCertificates` reload live handshake material ([#629](https://github.com/kgz/awsl/issues/629); same reload path as NLB TLS [#594](https://github.com/kgz/awsl/issues/594)). |

| Health | TCP connect, or HTTP/HTTPS GET of `HealthCheckPath` honouring `Matcher.HttpCode`. `describe-target-health` and new connections skip `unhealthy` targets. |
| `host_override` | Internal dial address for ECS bridge host ports (`host.docker.internal`). Survives API `RegisterTargets` rebuilds ([#603](https://github.com/kgz/awsl/issues/603); set by [#247](https://github.com/kgz/awsl/issues/247)). |
| DNS | LocalEmu and workloads on the LB VPC get the name in `/etc/hosts` (VPC address). The host list is `.awsbox/elbv2.hosts` (edge address for internet-facing). |
| VPC_LINK | REST `HTTP_PROXY` integrations with NLB DNS as the URI resolve and forward through the TCP listener ([apigw-rest.md](apigw-rest.md)). |
| Scheme | Internal listeners bind the VPC address only, so the compose-network address refuses the port. |
| LB SG membership | LocalEmu’s VPC address is a member of the load balancer’s security groups so target rules that reference the LB SG admit health checks and forwards ([#768](https://github.com/kgz/stackwrangler/issues/768); `SetSecurityGroups` updates membership). |
| Dev persistence | With `PERSISTENCE=1` / `--dev`, moto ELBv2 state is saved; on load the provider rebuilds LB DNS, target groups, registered targets, listener sockets (incl. ACM TLS), and rules, and rejoins LB VPC networks ([#770](https://github.com/kgz/stackwrangler/issues/770)). |

Internet-facing listeners are reached at the LocalEmu container's compose-network IP (host → that IP works on Linux). Ports 80 and 443 are not published on the host, because those ports are often already taken.

## Gaps

- Console list + detail (listeners, target health) under `/ec2/load-balancers` ([#241](https://github.com/kgz/stackwrangler/issues/241)). Create load balancer / Create listener remain `disabled` + `title="To implement"`.
- TLS does not load the ACM certificate attached at create time ([#242](https://github.com/kgz/awsl/issues/242)).
- Health checks are TCP connects. An HTTP 5xx still counts as healthy ([#243](https://github.com/kgz/awsl/issues/243)).
- Client-IP preservation depends on host iptables. When DNAT is installed, the target `SG_IN` sees the caller; when it is not, the userspace proxy source is LocalEmu’s VPC address and the target SG must allow that proxy `/32` (or subnet) — covered by `elbv2-nlb-client-ip-sg-smoke.sh` ([#236](https://github.com/kgz/awsl/issues/236)).
- ECS bridge-mode tasks behind an instance target group: the listener dials the EC2 container address, but bridge host ports are published on the Docker host. [#247](https://github.com/kgz/awsl/issues/247) sets `Target.host_override`; [#603](https://github.com/kgz/awsl/issues/603) keeps that override across `RegisterTargets`.
- Classic ELB is not this path.
- `elbv2-smoke.sh` needs EC2 containers; the mirror resource-id start.d patch breaks them on beta ([#299](https://github.com/kgz/awsl/issues/299)).
