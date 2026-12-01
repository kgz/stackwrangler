# WAFv2 / WAF Classic (local)

LocalEmu `wafv2` (moto) + `waf` (classic list stub) on `:4566`.

**Control plane** creates WebACLs and associations. **Narrow data-plane eval** runs on associated **API Gateway REST stages** only: `ByteMatchStatement` (and `And`/`Or`/`Not` of those) can `Block` → HTTP **403** (`WafFiltered` / `{"message":"Forbidden"}`). Rate-based and managed rule groups are **not** evaluated. ALB / CloudFront associations are store-only (no edge inspect).

## Smokes

```bash
./bin/stackwrangler up --force
./smokes/networking/waf-smoke.sh          # CFN WebACL + Association + SSM; create/update/delete
./smokes/networking/waf-authz-smoke.sh    # deny CreateWebACL

./smokes/networking/waf-smoke.sh            # create WebACL + associate + get/list
./smokes/networking/waf-rule-eval-smoke.sh  # ByteMatch header → 403; allow + rate skip
./smokes/networking/waf-authz-smoke.sh      # deny CreateWebACL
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

| Rule evaluation / edge block | **Narrow** on API GW REST: `ByteMatchStatement` (+ boolean combinators), `NONE`/`LOWERCASE` transforms → Block **403**. Rate / managed / geo / IP set / ALB edge: **not evaluated** ([#326](https://github.com/kgz/stackwrangler/issues/326)) |
| WAF Classic | List stubs only (`ListWebACLs`, …) |
| Console | None → [#324](https://github.com/kgz/stackwrangler/issues/324) |
| CFN `AWS::WAFv2::*` | Not in LocalEmu CFN providers → [#325](https://github.com/kgz/stackwrangler/issues/325) |
