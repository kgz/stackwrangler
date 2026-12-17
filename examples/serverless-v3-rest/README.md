# serverless-v3-rest (replication fixture)

Dummy [Serverless Framework v3](https://www.serverless.com/) project that mimics a real REST stack for awsbox. Handlers are stubs; the AWS shape matters. Parent ticket: [#185](https://github.com/kgz/awsl/issues/185). Each slice under `slices/<name>/` is standalone so a ticket's smoke runs without the rest.

| Piece | Role |
|-------|------|
| `serverless.yml` | `deploymentMethod: direct`, named deploy bucket, esbuild, per-function IAM, `${ssm:…}`, http + schedule + S3 events |
| `resources/cfn.yml` | DynamoDB, KMS, Secrets Manager |
| `resources/rest-api.js` | `AWS::ApiGateway::RestApi` with OpenAPI `Body` |
| `resources/vpc-link-ecs.yml` | VPC Link → internal NLB → ECS shape stub (`DesiredCount: 0`) |
| S3 uploads bucket | Created by the `onObject` `s3` event (not in `cfn.yml`) |
| `slices/<name>/` | Standalone services from later tickets (each has its own smoke) |

`serverless-domain-manager` is **not** wired here ([#329](https://github.com/kgz/awsl/issues/329); custom domain via CLI: `./smokes/apigw/apigw-rest-smoke.sh`). REQUEST authorizer on Serverless `http` events is deferred ([#328](https://github.com/kgz/awsl/issues/328)); the authorizer Lambda is still deployed for shape.

## Against awsbox

```bash
./bin/awsbox up
./bin/stackwrangler-profile write --force   # credentials for profile local

# All Serverless AWS calls (including S3 artifacts) hit LocalEmu (org-path brain).
# Profile `local` already points S3 at :4566; AWS_ENDPOINT_URL is still fine for SDKs.
export AWS_ENDPOINT_URL="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
export AWS_ACCESS_KEY_ID=awsbox AWS_SECRET_ACCESS_KEY=awsboxawsbox
export AWS_DEFAULT_REGION=us-east-1
# Optional: --aws-profile local for keys (S3 already LocalEmu); set AWS_ENDPOINT_URL for SDK clients if needed.

aws s3 mb "s3://awsbox-sls-deploy" --endpoint-url "$AWS_ENDPOINT_URL"
aws ssm put-parameter --name /demo/rest/dev/app-name --type String --value my-app --overwrite \
  --endpoint-url "$AWS_ENDPOINT_URL"
# LocalEmu reserves /awsbox* SSM names.

cd examples/serverless-v3-rest && npm i
export AWSBOX_SLSE_DEPLOY_BUCKET=awsbox-sls-deploy AWSBOX_SLSE_SUFFIX=dev
npx serverless deploy --stage local
```

Without editing `serverless.yml` (or for projects that lack `serverless-localstack`), run Serverless through the wrapper — see [docs/serverless-stackwrangler.md](../../docs/serverless-stackwrangler.md#without-editing-serverlessyml-stackwrangler-sls3) ([#344](https://github.com/kgz/stackwrangler/issues/344)):

```bash
./bin/stackwrangler sls3 --cwd examples/serverless-v3-rest -- deploy --stage local
```

Smoke (creates deploy bucket + SSM param, deploy → invoke → redeploy → remove):

```bash
./smokes/iac/serverless-v3-smoke.sh
```

Sad path (deploy bucket present, missing `${ssm:…}` param — exits 0 only when failure is observed) [#330](https://github.com/kgz/awsl/issues/330):

```bash
./smokes/iac/serverless-v3-sad-smoke.sh
```

Slice status (parent + any `slices/*` present):

```bash
./bin/serverless-v3-fixture-check.sh
```

## Slices

| Slice | Ticket | Smoke |
|-------|--------|-------|
| _(parent)_ | [#185](https://github.com/kgz/awsl/issues/185) · sad [#330](https://github.com/kgz/awsl/issues/330) | `./smokes/iac/serverless-v3-smoke.sh`, `./smokes/iac/serverless-v3-sad-smoke.sh` |
| [api-keys](slices/api-keys/) | [#294](https://github.com/kgz/awsl/issues/294) | `./smokes/apigw/apigw-usage-plan-smoke.sh` |
| [transfer-out](slices/transfer-out/) | [#295](https://github.com/kgz/awsl/issues/295) | `./smokes/transfer/transfer-connector-smoke.sh` |
| [ddb](slices/ddb/) | [#296](https://github.com/kgz/awsl/issues/296) | `./smokes/data/dynamodb-depth-smoke.sh` |
| [schedule](slices/schedule/) | [#297](https://github.com/kgz/awsl/issues/297) | `./smokes/messaging/events-schedule-smoke.sh` · `./smokes/messaging/events-schedule-cadence-smoke.sh` |
| [apigw-authz](slices/apigw-authz/) | [#190](https://github.com/kgz/awsl/issues/190) | `./smokes/apigw/apigw-rest-smoke.sh` |
| [transfer-in](slices/transfer-in/) | [#141](https://github.com/kgz/awsl/issues/141) | `./smokes/transfer/transfer-key-smoke.sh` |
| [waf](slices/waf/) | [#55](https://github.com/kgz/awsl/issues/55) | `./smokes/networking/waf-smoke.sh` |
| [dns](slices/dns/) | [#56](https://github.com/kgz/awsl/issues/56) | `./smokes/networking/route53-smoke.sh` |
| [domain-manager](slices/domain-manager/) | [#329](https://github.com/kgz/awsl/issues/329) | `./smokes/iac/serverless-v3-domain-manager-smoke.sh` |
| [acm](slices/acm/) | [#74](https://github.com/kgz/awsl/issues/74) | `./smokes/security/acm-smoke.sh` |
| [asg](slices/asg/) | [#83](https://github.com/kgz/awsl/issues/83) | `./smokes/compute/autoscaling-smoke.sh` |
| [codedeploy](slices/codedeploy/) | [#98](https://github.com/kgz/awsl/issues/98) | `./smokes/compute/codedeploy-smoke.sh` |
| [egress](slices/egress/) | [#230](https://github.com/kgz/awsl/issues/230) | `./smokes/networking/vpc-egress-smoke.sh` |
