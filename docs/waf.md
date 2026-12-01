# WAFv2 / WAF Classic (local)

LocalEmu `wafv2` (moto) + `waf` (classic list stub) on `:4566`.

**Control plane only.** Creating a WebACL and associating it to an API Gateway stage stores the association; **rule evaluation is not real edge WAF** — requests are not inspected or blocked by rate/managed rules.

## Smokes

```bash
./bin/stackwrangler up --force
./smokes/networking/waf-smoke.sh          # CFN WebACL + Association + SSM; create/update/delete
./smokes/networking/waf-authz-smoke.sh    # deny CreateWebACL
```

## Console

Local console: [http://127.0.0.1:3000/wafv2](http://127.0.0.1:3000/wafv2) — Web ACLs list + detail (rules + associations). Create / associate / delete are honest stubs (`title="To implement"`). Designs: `design/stackwrangler-console/screens/wafv2-*.html`. Docs shot: [#899](https://github.com/kgz/stackwrangler/issues/899).

## Profile

`./bin/stackwrangler up --force` writes profile `local`, which sends `wafv2` / `waf` to the LocalEmu endpoint.

## Slice

`examples/serverless-v3-rest/slices/waf/` — CFN `AWS::WAFv2::WebACL`, `AWS::WAFv2::WebACLAssociation`, and SSM ARN. Smoke deploys the template through CloudFormation (LocalEmu providers in `localemu-patches/wafv2_cfn_providers.py`).

## Limits

| Area | Behaviour |
|------|-----------|
| Create / get / list WebACL | Working (moto) |
| Associate ↔ API GW stage | Working; `get-web-acl-for-resource` / `list-resources-for-web-acl` |
| CFN `AWS::WAFv2::WebACL` / `WebACLAssociation` | Working (create / update / delete) |
| Rule evaluation / edge block | **Not implemented** — [#326](https://github.com/kgz/awsl/issues/326) |
| WAF Classic | List stubs only (`ListWebACLs`, …) |
| Console | Web ACLs list + detail (`/wafv2`) — create/associate/delete stubs · [#324](https://github.com/kgz/stackwrangler/issues/324) |
| CFN `AWS::WAFv2::*` | Not in LocalEmu CFN providers → [#325](https://github.com/kgz/awsl/issues/325) |

| Console | None → [#324](https://github.com/kgz/awsl/issues/324) |
