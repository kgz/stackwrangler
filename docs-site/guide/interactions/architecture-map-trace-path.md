# Architecture map — Trace Path / reachability

Live **Trace Path** and passive reachability findings on `/architecture`. Pick A → B; the sheet lists hops with green OK or red **BLOCKED** cards. The founding story is the NLB hairpin: a target that calls its own load balancer with `preserve_client_ip` drops the loopback.

**Status:** partial · Live lab + Trace Path core shipped on `main` ([#921](https://github.com/kgz/stackwrangler/issues/921)–[#924](https://github.com/kgz/stackwrangler/issues/924), [#930](https://github.com/kgz/stackwrangler/issues/930)). Hop packs (NACL / VPC endpoints / Lambda-in-VPC / DNS+policy · [#925](https://github.com/kgz/stackwrangler/issues/925)–[#929](https://github.com/kgz/stackwrangler/issues/929)) ship with the next reachability cut — fixtures/smokes land then; see DRAFT in [Changelog](/guide/changelog).

## How errors surface

| Surface | What you see |
|---------|----------------|
| **Reachability risk banner** | Red strip under the toolbar: counts by finding class, plus the `BLOCKED: …` reasons Trace Path will use |
| **Red node badges** | Severity count on the node icon; filter **Findings only** to hide clean nodes |
| **Findings drawer** | Click a badged node — sheet lists each check id, severity, and copy (e.g. `reachability.alb_target_sg_mismatch`) |
| **Trace Path hop cards** | Enable **Trace Path tool**, click A then B. Hop list shows OK / BLOCKED with a **network-blocked** or **policy-blocked** chip |

## Sequence

1. `./bin/stackwrangler up` then `./bin/stackwrangler console` — http://127.0.0.1:3000 on the Linux host.
2. Seed the Trace Path lab (own VPC, tagged `awsbox:lab-scope=trace-path`):

```bash
./bin/architecture-map-trace-path-seed.sh
```

3. Open `/architecture`. Expect the **Reachability risk** banner and badges on SG-mismatch, fake-public, NAT, and related nodes.
4. **Hairpin / NLB preserve_client_ip:** Enable Trace Path → set port `80` → click `sw-trace-nlb-self` twice (A=B). Hop sheet ends with `BLOCKED: NLB preserve_client_ip loopback`.
5. **SG mismatch:** A=`sw-trace-sg-alb`, B=`sw-trace-alb-bad` → `BLOCKED: target SG does not allow LB SG` and a blocked-hop badge on the map.
6. **Healthy path:** A=`sw-trace-sg-alb`, B=`sw-trace-alb-ok` → Reachable with green hops.
7. Tear down the lab: `./bin/architecture-map-trace-path-seed.sh --down`.

## Labs / fixtures

| Lab | Role |
|-----|------|
| `./bin/architecture-map-trace-path-seed.sh` | Live NLB hairpin, ALB SG mismatch, fake-public, NAT blackhole / no-EIP ([#921](https://github.com/kgz/stackwrangler/issues/921)–[#924](https://github.com/kgz/stackwrangler/issues/924)) |
| `testdata/architecture-map/trace-path-hairpin.fixture.json` | Hairpin / loopback pure cases |
| `testdata/architecture-map/trace-path-nlb-loopback.fixture.json` | NLB preserve_client_ip shapes |
| `testdata/architecture-map/trace-path-sg-crosszone.fixture.json` | SG mismatch + cross-zone |
| `testdata/architecture-map/trace-path-fake-public-nat.fixture.json` | Fake-public / NAT |
| `testdata/architecture-map/trace-path-nacl.fixture.json` *(next cut)* | NACL ephemeral return leg ([#925](https://github.com/kgz/stackwrangler/issues/925)) |
| `testdata/architecture-map/trace-path-vpce.fixture.json` *(next cut)* | VPC endpoint traps ([#926](https://github.com/kgz/stackwrangler/issues/926)) |
| `testdata/architecture-map/trace-path-lambda-vpc.fixture.json` *(next cut)* | Lambda in VPC, no egress ([#927](https://github.com/kgz/stackwrangler/issues/927)) |
| `testdata/architecture-map/trace-path-policy-deny.fixture.json` *(next cut)* | DNS flags + policy-blocked vs network-blocked ([#929](https://github.com/kgz/stackwrangler/issues/929)) |

Live NACL finding shot for #946 used an ad-hoc NACL on the Trace Path lab VPC (no dedicated `bin/` seed). VPC endpoint / Lambda-in-VPC / policy-deny **UI shots were not captured** — no live seed scripts on `main` yet; fixture smokes land with the hop-pack cut.

## Prove it

On `main` today:

```bash
./bin/architecture-map-trace-path-smoke.sh
./bin/architecture-map-network-audits-smoke.sh
```

Hop-pack smokes (`architecture-map-nacl-smoke.sh`, `architecture-map-vpce-smoke.sh`, `architecture-map-lambda-vpc-smoke.sh`, `architecture-map-policy-deny-smoke.sh`) ship with the next cut.

## Console

![Reachability risk banner](/assets/console/architecture-map-reachability-banner.png)

![NLB preserve_client_ip loopback in Trace Path](/assets/console/architecture-map-nlb-preserve-client-ip.png)

![Trace Path hairpin A=B](/assets/console/architecture-map-trace-path-hairpin.png)

![SG mismatch blocked hop](/assets/console/architecture-map-trace-path-sg-mismatch.png)

![Reachable green hops](/assets/console/architecture-map-trace-path-reachable.png)

![Findings drawer](/assets/console/architecture-map-findings-drawer.png)

![NACL ephemeral return finding](/assets/console/architecture-map-nacl-finding.png)

Guide: [Architecture map](../architecture-map) · Registry: [console-shots.md](https://github.com/kgz/stackwrangler/blob/main/docs/console-shots.md).
