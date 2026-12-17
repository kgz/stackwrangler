# Slice: domain-manager (#329)

`serverless-domain-manager` v7 on Serverless v3: `serverless deploy --stage local` creates the API Gateway custom domain (`autoDomain`) and a base-path mapping (`v1`) to the service's REST API. Route 53 is skipped (`createRoute53Record: false`); call it with a `Host` header.

```bash
./smokes/iac/serverless-v3-domain-manager-smoke.sh
```

The smoke requests the ACM certificate the plugin looks up by name, deploys as an assumed role, not admin keys (`iam` limited to `role/awsbox-dm-*`, `s3` to the deploy bucket, other services `*`), curls `Host: <domain>` + `/v1/hello`, then runs `remove` (drops mapping + domain). Docs: [serverless-stackwrangler.md](../../../../docs/serverless-stackwrangler.md#serverless-domain-manager-v3).
