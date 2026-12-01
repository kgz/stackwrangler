# Step Functions console Start execution

State-machine detail opens a **Start execution** modal (optional name + JSON input) against LocalEmu `states:StartExecution`.

**Status:** shipped

## Sequence

1. Stack up; console on `http://127.0.0.1:3000` (`./bin/stackwrangler up` then `./bin/stackwrangler console`).
2. Open `/stepfunctions` → state machine detail (or seed `docs-demo-sfn` — [console-shots](https://github.com/kgz/stackwrangler/blob/main/docs/console-shots.md)).
3. **Start execution** → modal: optional name, JSON input (default `{}`).
4. Submit → execution row on the Executions tab; invalid JSON stays on the modal with an error.
5. Execution **name** → detail (`DescribeExecution` input/output; Events via `GetExecutionHistory`) · [#634](https://github.com/kgz/awsl/issues/634).
6. CLI path: `./smokes/messaging/sfn-smoke.sh` (Pass → `SUCCEEDED`).

## Prove it

```bash
./smokes/messaging/sfn-smoke.sh
./smokes/messaging/sfn-authz-smoke.sh
cd console && yarn playwright test e2e/sfn-state-machines.spec.ts --project=chromium
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · Step Functions · e2e covers modal + invalid JSON ([#610](https://github.com/kgz/stackwrangler/issues/610)).

## Console

List chrome: [sfn-state-machines](/assets/console/sfn-state-machines.png).

![Start execution modal](/assets/console/sfn-start-execution.png)

Seed + re-capture: [console-shots](https://github.com/kgz/stackwrangler/blob/main/docs/console-shots.md) · `./bin/docs-capture.sh -g 'start execution'`.
