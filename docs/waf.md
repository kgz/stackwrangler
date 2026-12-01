# WAFv2 / WAF Classic (local)

LocalEmu `wafv2` (moto) + `waf` (classic list stub) on `:4566`.

**Control plane** creates WebACLs and associations. **Narrow data-plane eval** runs on associated **API Gateway REST stages** only: `ByteMatchStatement` (and `And`/`Or`/`Not` of those) can `Block` → HTTP **403** (`WafFiltered` / `{"message":"Forbidden"}`). Rate-based and managed rule groups are **not** evaluated. ALB / CloudFront associations are store-only (no edge inspect).

## Smokes

```bash
./bin/stackwrangler up --force
./smokes/networking/waf-smoke.sh            # create WebACL + associate + get/list
./smokes/networking/waf-rule-eval-smoke.sh  # ByteMatch header → 403; allow + rate skip
./smokes/networking/waf-authz-smoke.sh      # deny CreateWebACL
```

## Profile

`./bin/stackwrangler up --force` writes profile `local`, which sends `wafv2` / `waf` to the LocalEmu endpoint.

## Slice

`examples/serverless-v3-rest/slices/waf/` — CFN shape (`AWS::WAFv2::WebACL`, `WebACLAssociation`, SSM ARN). Smoke applies the same shape via CLI (LocalEmu CFN has no WAFv2 resource providers yet — see Debt).

## Limits

| Area | Behaviour |
|------|-----------|
| Create / get / list WebACL | Working (moto) |
| Associate ↔ API GW stage | Working; `get-web-acl-for-resource` / `list-resources-for-web-acl` |
| Rule evaluation / edge block | **Narrow** on API GW REST: `ByteMatchStatement` (+ boolean combinators), `NONE`/`LOWERCASE` transforms → Block **403**. Rate / managed / geo / IP set / ALB edge: **not evaluated** ([#326](https://github.com/kgz/stackwrangler/issues/326)) |
| WAF Classic | List stubs only (`ListWebACLs`, …) |
| Console | None → [#324](https://github.com/kgz/stackwrangler/issues/324) |
| CFN `AWS::WAFv2::*` | Not in LocalEmu CFN providers → [#325](https://github.com/kgz/stackwrangler/issues/325) |
