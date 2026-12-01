# Network Firewall + Firewall Manager (local)

LocalEmu `network-firewall` (stub_providers for policy/rule-group; moto fallthrough for firewall create/list) and `fms` (stub_providers) on `:4566`.

## Packet filtering (#441)

Local-only **`EvaluatePacket`** (not an AWS public API) evaluates a 5-tuple against a firewall policy (or a single rule group):

| Path | Behaviour |
|------|-----------|
| Stateless `MatchAttributes` | First matching rule by `Priority` → `aws:pass` / `aws:drop` |
| Suricata `RulesString` | Narrow header match; action-order `pass` then `drop` |
| No match | Policy `StatelessDefaultActions[0]` (usually `aws:pass`) |

This is a dataplane **probe**, not inline VPC/ENI interception. Call it with a SigV4 JSON request (`X-Amz-Target: NetworkFirewall_20201112.EvaluatePacket`) — see the packet smoke.

FMS still does **not** push protections into member accounts.

**Control plane + limited FMS fan-out.** Creating rule groups, firewall policies, and FMS policies stores API state. **Packets are not filtered.** FMS `SECURITY_GROUPS_COMMON` with `IncludeMap.ACCOUNT` creates a managed security group in each in-scope member account (see multi-account keys in [multi-account.md](multi-account.md)).

## Smokes

```bash
./bin/stackwrangler up --force   # after SERVICES / start.d change
./smokes/networking/network-firewall-fms-smoke.sh
./smokes/networking/network-firewall-fms-authz-smoke.sh  # deny CreateRuleGroup / PutPolicy
./smokes/networking/network-firewall-packet-smoke.sh     # EvaluatePacket allow/deny

# multi-account required (AWSBOX_ACCOUNT_IDS=awsbox-a=…,awsbox-b=…):
./smokes/networking/fms-org-enforcement-smoke.sh
```

`AWSBOX_NFW_KEEP=1` / `AWSBOX_FMS_ORG_KEEP=1` (or `KEEP=1`) skips teardown while iterating.

## Profile

`./bin/stackwrangler-profile write --force` sends `network-firewall` / `fms` to the LocalEmu endpoint.


## Console

React (grey-rose): `/network-firewall/firewalls`, `/network-firewall/policies`, `/network-firewall/rule-groups` (+ detail). Create / Actions remain `disabled` + `title="To implement"`. Designs: `design/stackwrangler-console/screens/network-firewall-*.html`.

## Limits

| Area | Behaviour |
|------|-----------|
| Rule group create / describe / list / delete | Working (stub_providers) |
| Firewall policy create / describe / list / delete | Working (stub_providers) |
| Firewall create / describe / list | moto (needs a policy ARN) |
| Packet filtering / Suricata eval | Local `EvaluatePacket` pass/drop (#441); no inline VPC filter |
| FMS Put/Get/List/Delete policy | Working (in-memory stub) |
| FMS org enforcement / account fan-out | SECURITY_GROUPS_COMMON fan-out → [#442](https://github.com/kgz/stackwrangler/issues/442) |
| Network Firewall console | List/detail (Create stubbed) → [#438](https://github.com/kgz/stackwrangler/issues/438) |
| Firewall Manager console | List + detail (Create/Delete/Edit stubbed) → [#439](https://github.com/kgz/stackwrangler/issues/439) |
| Authz (deny-user) | Smoked → `./smokes/networking/network-firewall-fms-authz-smoke.sh` ([#440](https://github.com/kgz/stackwrangler/issues/440)) |

| FMS `SECURITY_GROUPS_COMMON` org fan-out | Working — managed SG in IncludeMap accounts; List/GetComplianceStatus |
| Other FMS policy types (WAFV2, NETWORK_FIREWALL, …) | Stored only — no member fan-out yet |
| Network Firewall console | None → [#438](https://github.com/kgz/stackwrangler/issues/438) |
| Firewall Manager console | None → [#439](https://github.com/kgz/stackwrangler/issues/439) |
| Authz (deny-user) | Smoked → [#440](https://github.com/kgz/stackwrangler/issues/440) |
