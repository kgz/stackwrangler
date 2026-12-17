# Serverless Framework → LocalEmu deploy

Developer runs Serverless Framework (v3 or v4) against the local account: package → deploy → invoke. v4 goes through `./bin/stackwrangler sls` (DNS + TLS redirect); do not point SDK v2 at real AWS.

**Status:** partial · Gaps: REQUEST authorizer [#328](https://github.com/kgz/stackwrangler/issues/328) · Shipped: `serverless-domain-manager` slice [#329](https://github.com/kgz/stackwrangler/issues/329)

Full runbook: [serverless-stackwrangler.md](https://github.com/kgz/stackwrangler/blob/main/docs/serverless-stackwrangler.md).

## Sequence

```mermaid
flowchart LR
  Dev[Developer] --> SLS[Serverless_CLI]
  SLS -->|v3 localstack_plugin AWS_ENDPOINT_URL| LocalEmu
  SLS -->|v4 stackwrangler_sls| Redirect[aws_redirect_DNS_TLS]
  Redirect --> LocalEmu
  LocalEmu --> CFN[CloudFormation]
  LocalEmu --> Lambda
```

1. Bring the stack up on the Linux host (`./bin/stackwrangler up`). LocalEmu listens on `127.0.0.1:4566`.
2. Write profile `local`; use LocalEmu for S3/SSM (not SeaweedFS).
3. **v3:** plugins (`serverless-localstack`, esbuild, iam-roles) + named deploy bucket + SSM params → `serverless deploy` → hit `/public/health` → remove.
4. **v4:** set `SERVERLESS_ACCESS_KEY` or `SERVERLESS_LICENSE_KEY` (Framework phones home for the key). Run `./bin/stackwrangler sls --cwd <service> -- deploy --stage local`. Wrapper puts the CLI on the Docker network with `--dns` to aws-redirect and the local CA — SDK v2 ignores `AWS_ENDPOINT_URL`, so without redirect it would hit real AWS.
5. Happy path: deploy → invoke / SNS→SQS→Lambda (v4 fixture) → redeploy → remove. Sad paths: missing `${ssm:…}` (v3), missing auth / TLS-down / missing `Fn::ImportValue` (v4).

## Prove it

```bash
./smokes/iac/serverless-v3-smoke.sh
./smokes/iac/serverless-v3-sad-smoke.sh
./smokes/iac/serverless-v4-smoke.sh
./smokes/iac/serverless-v4-role-arn-smoke.sh
./smokes/iac/serverless-v4-workspace-smoke.sh
```

Needs a Serverless Inc access or license key for v4. Deploy-as-role: prefer `--role-arn` / `--use-session-env` over admin keys ([#522](https://github.com/kgz/stackwrangler/issues/522)).
