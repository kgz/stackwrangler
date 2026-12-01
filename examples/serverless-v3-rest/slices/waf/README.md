# Slice: waf (#55)

CFN shape for `AWS::WAFv2::WebACL` (rate + managed-style rule) and `AWS::WAFv2::WebACLAssociation` to a REST API stage, with the ACL ARN in SSM (`${ssm:...}` consumers).

**Smoke:** `./smokes/networking/waf-smoke.sh` (CFN deploy of this template against LocalEmu). Narrow ByteMatch→403 on API GW REST; rate/managed not evaluated — see [docs/waf.md](../../../../docs/waf.md).

Parent fixture `examples/serverless-v3-rest/` is owned by #185; this slice runs alone via the smoke.
