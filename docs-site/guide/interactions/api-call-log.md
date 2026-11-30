# API call log (CloudTrail-lite)

Local CloudTrail-lite records every AWS API call a workload made (Lambda, ECS task, CLI profile), with allow/deny. Bodies are not stored. Console at `/cloudtrail`; JSON at `GET /_awsl/calls`.

**Status:** partial · Gaps: ECS/CLI workload attribution smoke [#602](https://github.com/kgz/stackwrangler/issues/602)

## Sequence

1. Workload calls LocalEmu (`IAM_ENFORCEMENT=1`). Enforcer appends a row: time, workload id, principal, service, action, resources, result, reason.
2. Inspect: console `/cloudtrail` (filter workload / service / action / result), or `GET http://127.0.0.1:4566/_awsl/calls?…`, or `./bin/stackwrangler calls […]`.
3. Clear the ring buffer: `DELETE /_awsl/calls` or `./bin/stackwrangler calls --clear`.
4. In smokes, assert with `smokes/lib/api-call-log.sh` (`api_call_log_assert_exactly`, `api_call_log_assert_no_calls`, `api_call_log_assert_denied`).

## CLI / HTTP

```bash
# List (optional filters)
./bin/stackwrangler calls --workload my-fn --result denied --limit 50
curl -s 'http://127.0.0.1:4566/_awsl/calls?workload=my-fn&result=denied'

# Clear
./bin/stackwrangler calls --clear
```

Query params: `workload`, `service`, `action` (fnmatch), `result` (`allowed`|`denied`), `since` (ISO or epoch), `limit`.

## Assertion helpers

```bash
source smokes/lib/api-call-log.sh
api_call_log_clear
# … invoke workload …
api_call_log_assert_exactly "$FN" 'secretsmanager:GetSecretValue'
api_call_log_assert_no_calls "$FN" 's3:*'
api_call_log_assert_denied "$FN_DENY" 'secretsmanager:GetSecretValue' 'Sid=DenySecretRead'
```

Python: `smokes/lib/api_call_log_assert.py`.

## Prove it

```bash
./smokes/security/api-call-log-smoke.sh
./smokes/security/api-call-log-ecs-cli-smoke.sh   # #602; needs #194 hooks on LocalEmu
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · [test-paths](https://github.com/kgz/stackwrangler/blob/main/docs/test-paths.md) (API call log rows).

## Console

![API call log](/assets/console/api-call-log.png)

Shot: `/cloudtrail` filtered to **denied**, seed `user/docs-deny-user` + denied `s3:ListAllMyBuckets` (see [console-shots.md](https://github.com/kgz/stackwrangler/blob/main/docs/console-shots.md)). Capture: `./bin/docs-capture.sh` with console on `http://127.0.0.1:3000`.
