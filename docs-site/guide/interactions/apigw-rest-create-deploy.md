# API Gateway REST create / deploy

Console **Create REST API** (`/apigateway/rest-apis/create`) calls `CreateRestApi`. Detail **Deploy API** creates a deployment and stage. Add resources and methods on the detail page, then deploy before invoke.

**Status:** shipped

## Sequence

1. Open `/apigateway/rest-apis` → **Create** (`/apigateway/rest-apis/create`).
2. Name the API (Regional). Submit → detail at `/apigateway/rest-apis/:apiId`.
3. Create resource / method (MOCK, Lambda `AWS_PROXY`, or `HTTP_PROXY`), then **Deploy API** with a stage name.
4. Invoke via `http://127.0.0.1:4566/restapis/<api-id>/<stage>/_user_request_/<path>` (or CLI / Serverless OpenAPI import — [apigw-rest.md](https://github.com/kgz/stackwrangler/blob/main/docs/apigw-rest.md)).

## Prove it

```bash
./smokes/apigw/apigw-rest-smoke.sh
# console create + deploy + resource/method
cd console && yarn playwright test e2e/apigateway-rest-apis.spec.ts
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · API GW REST · [apigw-rest.md](https://github.com/kgz/stackwrangler/blob/main/docs/apigw-rest.md).

## Console

![REST APIs list](/assets/console/apigateway-rest-apis.png)

![Create REST API](/assets/console/apigateway-rest-api-create.png)

![Deploy API](/assets/console/apigateway-rest-api-deploy.png)
