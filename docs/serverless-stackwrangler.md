# Serverless Framework against awsbox
# Serverless Framework against stackwrangler
This document is about **Serverless Framework** (v3/v4) pointed at the local stackwrangler account. It is unrelated to Cloudflare Wrangler.
./bin/stackwrangler up
./bin/stackwrangler-profile write --force
- Yarn workspace: [examples/serverless-v4-workspace](../examples/serverless-v4-workspace/) — `stackwrangler sls --cwd packages/service` mounts the workspace root when `.bin/serverless` is hoisted ([#468](https://github.com/kgz/awsl/issues/468)); smoke `./smokes/iac/serverless-v4-workspace-smoke.sh`
| Maintainer local alias | `SERVERLESS_LOCAL_ONLY_LICENCE_KEY` | Mapped to `SERVERLESS_LICENSE_KEY` when the latter is unset (`./bin/stackwrangler sls` + smoke) | No |
2. Wrapper: `./bin/stackwrangler sls` (also `./bin/awsbox sls`) runs the CLI in a Node container on that network with `--dns <aws-redirect>`, `NODE_EXTRA_CA_CERTS`, fake keys, **no** `AWS_ENDPOINT_URL`, **no** `~/.aws` mount. The container runs as the host user (`--user $(id -u):$(id -g)`) with `HOME` on `.awsbox/sls-home` (Framework download cache) so `.serverless/` and build output are not root-owned on the project mount ([#469](https://github.com/kgz/awsl/issues/469)).
./bin/stackwrangler up
./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/topic -- deploy --stage local
./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/consumer -- deploy --stage local
`./bin/stackwrangler sls --cwd <package>` mounts the **workspace root** when the package’s `node_modules/.bin/serverless` (or `node_modules`) resolves above the package — yarn classic hoists that `.bin` as a symlink into the root — and sets the container workdir to the package. That keeps sibling workspace packages (e.g. `node_modules/@scope/*` → `packages/…`) resolvable for esbuild.
Prefer `./bin/stackwrangler sls -- … deploy`. If deploy hangs on S3 artifact upload (historically: aws-redirect deadlocked on `Expect: 100-continue` for zips ≳1 MB — fixed in [#467](https://github.com/kgz/awsl/issues/467)), or you need a path that never uses SDK v2 PutObject through the TLS edge:
./bin/stackwrangler up
./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/topic -- package --stage local
`package` still needs a valid Access/License key (licence host is not AWS DNS). `./bin/stackwrangler sls -- … deploy` treats a CLI exit 0 with no `Service deployed` / stack-complete marker as failure.


Use Serverless Framework against LocalEmu (`:4566`), not SeaweedFS S3.

## Endpoint + profile

```bash
./bin/stackwrangler up
./bin/awsbox-profile write --force

export AWS_ACCESS_KEY_ID=awsbox
export AWS_SECRET_ACCESS_KEY=awsboxawsbox
export AWS_DEFAULT_REGION=us-east-1
```

For **host** AWS CLI / SDK v3 calls against LocalEmu:

```bash
export AWS_ENDPOINT_URL="${AWSBOX_IAM_ENDPOINT:-http://127.0.0.1:4566}"
```

`AWS_ENDPOINT_URL` should point at LocalEmu for those clients (including deployment-bucket prep). Profile `local` already sends S3 to LocalEmu (`:4566`) — same org-path brain as console ([s3-backends.md](s3-backends.md)).

Optional S3-specific endpoint (virtual-hosted style clients):

```bash
export AWS_ENDPOINT_URL_S3=http://s3.localhost.localstack.cloud:4566
```

## v3

- Example: [examples/serverless-v3-rest](../examples/serverless-v3-rest/)
- Smoke: `./smokes/iac/serverless-v3-smoke.sh` (deploy → `/public/health` → redeploy → remove); sad: `./smokes/iac/serverless-v3-sad-smoke.sh` (missing `${ssm:…}` → deploy fails) [#330](https://github.com/kgz/awsl/issues/330)
- Slice status: `./bin/serverless-v3-fixture-check.sh`
- Uses plugins: `serverless-esbuild`, `serverless-iam-roles-per-function`, `serverless-localstack`

Pre-create the named deployment bucket and an SSM string (LocalEmu reserves `/awsbox*` parameter names):

```bash
aws s3 mb "s3://awsbox-sls-deploy" --endpoint-url "$AWS_ENDPOINT_URL"
aws ssm put-parameter --name /demo/rest/dev/app-name --type String --value my-app \
  --overwrite --endpoint-url "$AWS_ENDPOINT_URL"
```

### Without editing `serverless.yml`: `stackwrangler sls3`

Serverless v3 bundles AWS SDK **v2**, which ignores `AWS_ENDPOINT_URL`. Projects without `serverless-localstack` (or with its `host`/`edgePort` pointing elsewhere) would otherwise reach real AWS. `sls3` runs the project's Serverless v3 on the host with `tools/sls-v3-endpoint/preload.js` loaded through `NODE_OPTIONS`, which applies `AWS_ENDPOINT_URL` (default: the LocalEmu endpoint) and path-style S3 to every SDK v2 client. No plugin, profile hook or `serverless.yml` change is needed.

```bash
./bin/stackwrangler up
./bin/stackwrangler sls3 --cwd examples/serverless-v3-rest -- deploy --stage local
# act as the deploy role instead of admin keys (admin keys skip IAM):
./bin/stackwrangler sls3 --cwd examples/serverless-v3-rest \
  --role-arn arn:aws:iam::000000000000:role/MyDeployRole --session-name ci-deploy -- deploy --stage local
```

- Credentials: admin keys by default, `--role-arn` (assumed on LocalEmu STS) or `--use-session-env`; the principal is printed as `sls: deploying as …`.
- Fail closed: if the endpoint does not answer an STS call, or the preload does not load (it must print `sls3 preload active: endpoint=…` on stderr), `sls3` exits before starting Serverless. The preload also covers deep imports such as `aws-sdk/clients/s3`.
- Uses `node_modules/.bin/serverless` in `--cwd` when present, otherwise `npx serverless@3`. No licence key (v3). Set `AWS_ENDPOINT_URL` to override the endpoint.
- Smoke: `./smokes/iac/serverless-v3-endpoint-override-smoke.sh` (as an assumed role: the fixture with `serverless-localstack` removed, then the fixture unmodified; LocalEmu's call log must show `CreateStack` by the assumed role; deep-import and spaced-path checks; sad: unreachable endpoint refused) [#344](https://github.com/kgz/stackwrangler/issues/344)

### serverless-domain-manager (v3)

[examples/serverless-v3-rest/slices/domain-manager](../examples/serverless-v3-rest/slices/domain-manager/) runs `serverless-domain-manager` (v7) on `serverless deploy --stage local`: with `autoDomain: true` it creates the API Gateway custom domain, then the base-path mapping to the service's REST API. Needs `acm,apigateway` in `SERVICES`; `createRoute53Record: false` keeps Route 53 out of it (name the host with a `Host` header or `curl --resolve`).

```bash
./bin/stackwrangler up
aws acm request-certificate --domain-name api.example.test --endpoint-url "$AWS_ENDPOINT_URL"
cd examples/serverless-v3-rest/slices/domain-manager && npm i
AWS_ENDPOINT_URL=http://127.0.0.1:4566 npx serverless deploy --stage local
curl -H 'Host: api.example.test' http://127.0.0.1:4566/v1/hello
```

- The plugin uses AWS SDK v3, which honours `AWS_ENDPOINT_URL`; Serverless core still needs `serverless-localstack` (or `stackwrangler sls3`, [#344](https://github.com/kgz/awsl/issues/344)) for SDK v2.
- The plugin looks the certificate up by `certificateName` (the domain), so request it first.
- `serverless remove` drops the mapping and, with `autoDomain`, the domain. The deploy role needs `ecr:DescribeRepositories` (Serverless v3 `remove` calls it).
- Smoke: `./smokes/iac/serverless-v3-domain-manager-smoke.sh` — deploys as an assumed role, not admin keys (`iam` limited to `role/awsbox-dm-*`, `s3` to the deploy bucket; `cloudformation`/`apigateway`/`lambda`/`logs` stay `*`, `acm` read-only); sad: no certificate → deploy fails with the plugin's `Could not find an in-date certificate` error, no domain; unmapped base path / unknown host → 403 [#329](https://github.com/kgz/awsl/issues/329)

## v4

- Example: [examples/serverless-v4-sns-sqs](../examples/serverless-v4-sns-sqs/) (topic stack + SQS consumer)
- Smoke: `./smokes/iac/serverless-v4-smoke.sh` (happy: deploy topic → consumer → SNS keep → Lambda S3 → redeploy → remove; sad [#460](https://github.com/kgz/awsl/issues/460): missing auth, host aws without `AWS_ENDPOINT_URL` refuses real AWS, TLS-down, missing `Fn::ImportValue`, filter-drop)
- Deploy-role smoke: `./smokes/iac/serverless-v4-role-arn-smoke.sh` (`--role-arn` / `--use-session-env`; sad scoped `logs:DescribeLogGroups` → AccessDenied) ([#522](https://github.com/kgz/awsl/issues/522))
- Yarn workspace: [examples/serverless-v4-workspace](../examples/serverless-v4-workspace/) — `stackwrangler sls --cwd packages/service` mounts the workspace root when `.bin/serverless` is hoisted ([#468](https://github.com/kgz/awsl/issues/468)); smoke `./smokes/iac/serverless-v4-workspace-smoke.sh`
- Shape: `frameworkVersion: "4"`, `deploymentMethod: direct`, named `deploymentBucket`, built-in `build.esbuild` (`exclude: ["@aws-sdk/*"]`), native per-function `iamRoleStatements`, `${ssm:…}`, cross-stack `Fn::ImportValue` — **no** `serverless-localstack` / esbuild / iam-roles plugins

### Licence / auth (every command)

v4 requires authentication for **all** CLI commands, including `serverless package`. There is no offline free/dev bypass.

| Method | Env | Who | Offline? |
|--------|-----|-----|----------|
| Dashboard Access Key | `SERVERLESS_ACCESS_KEY` | Free individuals / orgs under $2M revenue; CI | No — CLI validates against Serverless Inc |
| License Key | `SERVERLESS_LICENSE_KEY` | Paid subscription | No — still phones home to validate the key |
| Maintainer local alias | `SERVERLESS_LOCAL_ONLY_LICENCE_KEY` | Mapped to `SERVERLESS_LICENSE_KEY` when the latter is unset (`./bin/stackwrangler sls` + smoke) | No |
| Interactive `serverless login` | (stores local access key) | Local machines | No |

Put the key in the environment (or `.env` sourced by smokes). Do **not** commit keys. See [`.env.example`](../.env.example) for the variable names.

Fake / empty keys fail with `Forbidden`.

### Deploy path: aws-redirect (required for `deploy` / `remove`)

Serverless Framework v4’s deploy path uses the AWS SDK **v2** bundled under `~/.serverless/releases/…/aws-sdk`. That SDK **ignores** `AWS_ENDPOINT_URL`, so `sts.amazonaws.com` / `cloudformation.<region>.amazonaws.com` would hit **real AWS**. Fake awsbox keys then fail with an invalid-token error; real keys on the machine would land in a real account.

Use the transparent redirect instead:

1. Compose profile `aws-redirect` — dual-role container under [`tools/aws-endpoint-redirect/`](../tools/aws-endpoint-redirect/): dnsmasq (AWS hostnames → proxy IP; everything else upstream) + TLS `:443` with **dynamic leaf certs per SNI** signed by `.awsbox/aws-redirect/ca.crt`, forwarding HTTP to LocalEmu `:4566` with the client `Host` kept.
2. Wrapper: `./bin/stackwrangler sls` (also `./bin/awsbox sls`) runs the CLI in a Node container on that network with `--dns <aws-redirect>`, `NODE_EXTRA_CA_CERTS`, fake keys, **no** `AWS_ENDPOINT_URL`, **no** `~/.aws` mount. The container runs as the host user (`--user $(id -u):$(id -g)`) with `HOME` on `.awsbox/sls-home` (Framework download cache) so `.serverless/` and build output are not root-owned on the project mount ([#469](https://github.com/kgz/awsl/issues/469)).
3. Fail closed: AWS names never resolve to public IPs. If the TLS edge is down, clients get a connection error — not real AWS.

```bash
./bin/stackwrangler up
# starts aws-redirect on first use (does not recreate LocalEmu; stack must already be up — #714)
export SERVERLESS_ACCESS_KEY=…   # or SERVERLESS_LICENSE_KEY / SERVERLESS_LOCAL_ONLY_LICENCE_KEY

cd examples/serverless-v4-sns-sqs && npm i
aws s3 mb s3://awsbox-sls4-deploy --endpoint-url http://127.0.0.1:4566
aws ssm put-parameter --name /demo/sls4/dev/app-name --type String --value my-app \
  --overwrite --endpoint-url http://127.0.0.1:4566

./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/topic -- deploy --stage local
./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/consumer -- deploy --stage local
```

`sls` / `ensure_aws_redirect` bring up **only** the `aws-redirect` container (`--no-deps`). They fail if LocalEmu is not already running, so a user compose override (e.g. `PERSISTENCE=1`, state volume) is not stripped mid-deploy ([#714](https://github.com/kgz/awsl/issues/714)). Smoke: `./smokes/iac/sls-aws-redirect-no-deps-smoke.sh`. For `up` itself, wire overrides through `STACKWRANGLER_COMPOSE_EXTRA` / `docker-compose.override.yml` / `.awsbox/compose.local.yml` ([#748](https://github.com/kgz/stackwrangler/issues/748) · [dev-mode.md](dev-mode.md)).

Manual compose (optional): `docker compose --profile aws-redirect up -d --no-deps aws-redirect`.

### Yarn / npm workspaces

`./bin/stackwrangler sls --cwd <package>` mounts the **workspace root** when the package’s `node_modules/.bin/serverless` (or `node_modules`) resolves above the package — yarn classic hoists that `.bin` as a symlink into the root — and sets the container workdir to the package. That keeps sibling workspace packages (e.g. `node_modules/@scope/*` → `packages/…`) resolvable for esbuild.

Example: [examples/serverless-v4-workspace](../examples/serverless-v4-workspace/) (`packages/service` imports `@awsbox/ws-shared`). Smoke: `./smokes/iac/serverless-v4-workspace-smoke.sh`.

Workaround if you prefer not to rely on detection: `--cwd <workspace root> -- deploy --config <package>/serverless.yml` (Serverless resolves `${file(…)}` and handlers relative to the config’s directory).

### Fallback: `package` via redirect, then CloudFormation (AWS CLI)

Prefer `./bin/stackwrangler sls -- … deploy`. If deploy hangs on S3 artifact upload (historically: aws-redirect deadlocked on `Expect: 100-continue` for zips ≳1 MB — fixed in [#467](https://github.com/kgz/awsl/issues/467)), or you need a path that never uses SDK v2 PutObject through the TLS edge:

1. Package through the redirect (same DNS/TLS container; `package` does not upload):
2. Upload `.serverless/*.zip` with the host AWS CLI against LocalEmu.
3. `aws cloudformation deploy` with `--endpoint-url`.

```bash
./bin/stackwrangler up
export SERVERLESS_ACCESS_KEY=…   # or LICENSE / LOCAL_ONLY alias
export AWS_ENDPOINT_URL=http://127.0.0.1:4566

./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/topic -- package --stage local
# Upload .serverless/*.zip to the deployment bucket (aws s3 cp … --endpoint-url "$AWS_ENDPOINT_URL"), then:
aws cloudformation deploy \
  --template-file .serverless/cloudformation-template-update-stack.json \
  --stack-name <service>-local \
  --capabilities CAPABILITY_NAMED_IAM \
  --endpoint-url "$AWS_ENDPOINT_URL"
```

`package` still needs a valid Access/License key (licence host is not AWS DNS). `./bin/stackwrangler sls -- … deploy` treats a CLI exit 0 with no `Service deployed` / stack-complete marker as failure.

### Deploy as the deploy role (admin keys skip IAM)

By default `stackwrangler sls` injects the admin keys (`STACKWRANGLER_ACCESS_KEY` / `SECRET_KEY`) and **no** session token. Admin keys skip IAM, so the deploy **can't fail on permissions**. A stack that deploys cleanly here can still get `AccessDenied` in CI, where it runs as a deploy role.

Example: a deploy role's policy scoped `logs:DescribeLogGroups` to log group ARNs. That action has no resource-level permissions (AWS service reference), so a scoped grant never matches, and CloudFormation's `AWS::Logs::LogGroup` handler calls it on every operation. Acting as a role with that exact statement, LocalEmu **denies** `describe-log-groups`, as AWS does. The stack had been deployed with admin keys, so it never showed.

When the question is "will this deploy in CI", deploy as the role CI uses:

1. Create the role from the real policy, with ARNs rewritten for the emulator (account `000000000000`, your region and stage), and a trust policy for the local root.
2. `aws sts assume-role` against the emulator, then export `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`.
3. Today: `package` via the redirect, then `aws cloudformation deploy` (fallback above) with those credentials. Built in: `stackwrangler sls --role-arn` ([#522](https://github.com/kgz/awsl/issues/522)).
4. Read the stack events for `AccessDenied`; also `remove` the stack, since rollback and delete need their own permissions. CFN resource creates/deletes now run as the caller (or stack `RoleARN`) through IAM ([#524](https://github.com/kgz/awsl/issues/524)); smoke: `./smokes/iac/cfn-caller-iam-smoke.sh`.
2. Run the wrapper with the role (it assumes against LocalEmu STS and prints the principal):

```bash
./bin/stackwrangler sls --cwd examples/serverless-v4-sns-sqs/topic \
  --role-arn arn:aws:iam::000000000000:role/MyDeployRole \
  --session-name ci-deploy -- \
  deploy --stage local
```

3. Or opt in to already-exported session credentials (so the admin default stays explicit):

```bash
aws --endpoint-url "$AWS_ENDPOINT_URL" sts assume-role \
  --role-arn arn:aws:iam::000000000000:role/MyDeployRole \
  --role-session-name ci-deploy --output json
# export AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN from Credentials
./bin/stackwrangler sls --use-session-env --cwd … -- deploy --stage local
```

4. Manual fallback without the flag: `package` via the redirect, then `aws cloudformation deploy` with those credentials (see above).
5. Read the stack events for `AccessDenied`; also `remove` the stack as the same role, since rollback and delete need their own permissions.

Smoke: `./smokes/iac/serverless-v4-role-arn-smoke.sh` (happy `--role-arn` on the v4 fixture; sad scoped `logs:DescribeLogGroups` → AccessDenied as that role).

LocalEmu CFN resource providers still inject internal credentials (`FIXME: use proper credentials` in the change-set executor), so a wrong deploy role may still create `AWS::Logs::LogGroup` via CFN even when `logs:DescribeLogGroups` as that role is denied. Probe the API as the role (or [#524](https://github.com/kgz/awsl/issues/524)) before trusting stack events alone.

Known blind spots: SNS `sns:Protocol` / `sns:Endpoint` conditions ([#518](https://github.com/kgz/awsl/issues/518)). Loosen only the affected statement, and say so.

`iam:SimulateCustomPolicy` / `SimulatePrincipalPolicy` evaluate with the same enforcer matchers as live calls (`./smokes/security/iam-simulate-policy-smoke.sh`). That can differ from real AWS’s IAM policy simulator for some resource-scoped actions (e.g. SNS attribute APIs on a topic ARN) — prefer the enforcer answer when checking deploy-role policies locally.
Known blind spots: SNS `sns:Protocol` / `sns:Endpoint` conditions ([#518](https://github.com/kgz/awsl/issues/518)) and `iam:SimulateCustomPolicy` ([#517](https://github.com/kgz/awsl/issues/517)). `iam:PermissionsBoundary` on CreateRole / role-policy ops is set ([#525](https://github.com/kgz/awsl/issues/525); [oidc.md](oidc.md)). `iam:PolicyARN` on Attach/Detach*Policy is set ([#648](https://github.com/kgz/stackwrangler/issues/648)). Loosen only the affected statement, and say so.
Known blind spots: `iam:SimulateCustomPolicy` ([#517](https://github.com/kgz/awsl/issues/517)) and other request-parameter condition keys listed in [iam-request-condition-keys.md](iam-request-condition-keys.md) (SNS Subscribe `sns:Protocol` / `sns:Endpoint` fixed in [#518](https://github.com/kgz/awsl/issues/518)). Loosen only the affected statement, and say so.

### Lambda → SQS from inside the function

This fixture validates **host SNS publish → SQS → Lambda ESM → S3**. Producers that call `SendMessage` with a QueueUrl host `sqs.<region>.localhost` from inside a Lambda container need [#459](https://github.com/kgz/awsl/issues/459).

## Gaps

| Gap | Ticket |
|-----|--------|
| REQUEST authorizer via Serverless `http` + CFN `PutMethod` | [#328](https://github.com/kgz/awsl/issues/328) |
| `serverless-domain-manager` | covered in `serverless-v3-domain-manager-smoke.sh` ([#329](https://github.com/kgz/awsl/issues/329)) |
| Smoke sad path (v3) | [#330](https://github.com/kgz/awsl/issues/330) |
| Smoke sad path (v4) | covered in `serverless-v4-smoke.sh` ([#460](https://github.com/kgz/awsl/issues/460)) |
| Deploy as a given role (`--role-arn` / `--use-session-env`) | covered in `serverless-v4-role-arn-smoke.sh` ([#522](https://github.com/kgz/awsl/issues/522)) |
