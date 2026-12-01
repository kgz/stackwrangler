# Slice: waf (#55)

CFN shape for `AWS::WAFv2::WebACL` (rate + managed-style rule) and `AWS::WAFv2::WebACLAssociation` to a REST API stage, with the ACL ARN in SSM (`${ssm:...}` consumers).

**Smoke:** `./smokes/networking/waf-smoke.sh` (CFN deploy of this template against LocalEmu). Rule evaluation is not real edge WAF — see [docs/waf.md](../../../../docs/waf.md).

**Smoke:** `./smokes/networking/waf-smoke.sh` (CLI deploy of this shape against LocalEmu). Local data-plane: associated API GW REST stages evaluate `ByteMatchStatement` → Block **403**; rate / managed / geo / IP / ALB are not evaluated — see [docs/waf.md](../../../../docs/waf.md) and `./smokes/networking/waf-rule-eval-smoke.sh`.

Parent fixture `examples/serverless-v3-rest/` is owned by #185; this slice runs alone via the smoke.
