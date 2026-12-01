# Network Firewall + Firewall Manager (local)

LocalEmu `network-firewall` (stub_providers for policy/rule-group; moto fallthrough for firewall create/list) and `fms` (stub_providers) on `:4566`.

**Control plane + limited FMS fan-out.** Creating rule groups, firewall policies, and FMS policies stores API state. **Packets are not filtered.** FMS `SECURITY_GROUPS_COMMON` with `IncludeMap.ACCOUNT` creates a managed security group in each in-scope member account (see multi-account keys in [multi-account.md](multi-account.md)).

## Smokes

```bash
./bin/stackwrangler up --force   # after SERVICES / start.d change
./smokes/networking/network-firewall-fms-smoke.sh
./smokes/networking/network-firewall-fms-authz-smoke.sh  # deny CreateRuleGroup / PutPolicy
# multi-account required (AWSBOX_ACCOUNT_IDS=awsbox-a=…,awsbox-b=…):
./smokes/networking/fms-org-enforcement-smoke.sh
```

`AWSBOX_NFW_KEEP=1` / `AWSBOX_FMS_ORG_KEEP=1` (or `KEEP=1`) skips teardown while iterating.

## Profile

`./bin/stackwrangler-profile write --force` sends `network-firewall` / `fms` to the LocalEmu endpoint.

## Limits

| Area | Behaviour |
|------|-----------|
| Rule group create / describe / list / delete | Working (stub_providers) |
| Firewall policy create / describe / list / delete | Working (stub_providers) |
| Firewall create / describe / list | moto (needs a policy ARN) |
| Packet filtering / Suricata eval | **Not implemented** → [#441](https://github.com/kgz/stackwrangler/issues/441) |
| FMS Put/Get/List/Delete policy | Working (in-memory stub) |
| FMS `SECURITY_GROUPS_COMMON` org fan-out | Working — managed SG in IncludeMap accounts; List/GetComplianceStatus |
| Other FMS policy types (WAFV2, NETWORK_FIREWALL, …) | Stored only — no member fan-out yet |
| Network Firewall console | None → [#438](https://github.com/kgz/stackwrangler/issues/438) |
| Firewall Manager console | None → [#439](https://github.com/kgz/stackwrangler/issues/439) |
| Authz (deny-user) | Smoked → [#440](https://github.com/kgz/stackwrangler/issues/440) |
