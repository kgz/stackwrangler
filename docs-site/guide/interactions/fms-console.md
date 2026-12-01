# Firewall Manager console list / detail

Console **Security policies** (`/fms`) lists LocalEmu FMS policies via `ListPolicies`. Detail at `/fms/policies/:policyId` calls `GetPolicy`. Create / Delete / Edit stay disabled stubs. Org enforcement is not real.

**Status:** partial · Gaps: create/delete/edit chrome; org fan-out [#442](https://github.com/kgz/stackwrangler/issues/442); product shots [#905](https://github.com/kgz/stackwrangler/issues/905) (from [#439](https://github.com/kgz/stackwrangler/issues/439)).

## Sequence

1. Seed a policy: `aws --profile local fms put-policy --policy file://policy.json` (or `./smokes/networking/network-firewall-fms-smoke.sh`).
2. Open `/fms` → security policies table.
3. Open a policy name → overview + policy settings tabs.
4. CLI prove: `./smokes/networking/network-firewall-fms-smoke.sh` · deny: `./smokes/networking/network-firewall-fms-authz-smoke.sh`.

## Prove it

```bash
./smokes/networking/network-firewall-fms-smoke.sh
./smokes/networking/network-firewall-fms-authz-smoke.sh
cd console && yarn playwright test e2e/fms-policies.spec.ts
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · Firewall Manager · [network-firewall.md](https://github.com/kgz/stackwrangler/blob/main/docs/network-firewall.md).

## Console

Product shots deferred (LocalEmu gate busy during #439) → [#905](https://github.com/kgz/stackwrangler/issues/905).
