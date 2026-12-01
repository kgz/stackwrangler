# Step Functions Pass execution

Create a Standard state machine with a single `Pass` state, start an execution, wait until `SUCCEEDED`.

**Status:** shipped

## Sequence

```mermaid
sequenceDiagram
  participant Cli as CLI / SDK
  participant IAM as IAM role
  participant SFN as Step Functions
  Cli->>IAM: CreateRole (states.amazonaws.com)
  Cli->>SFN: CreateStateMachine (Pass)
  Cli->>SFN: StartExecution
  SFN-->>Cli: SUCCEEDED
```

1. Stack up; endpoint `http://127.0.0.1:4566` (`aws --profile local`).
2. Create an IAM role trusted by `states.amazonaws.com`.
3. `create-state-machine` with a Pass definition + that role ARN.
4. `start-execution`; poll `describe-execution` until `SUCCEEDED`.
5. Sad path: deny-user `states:StartExecution` → AccessDenied.

## Prove it

```bash
./smokes/messaging/sfn-smoke.sh
./smokes/messaging/sfn-authz-smoke.sh
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · Step Functions. Console list/create/detail/Start execution: `console/e2e/sfn-state-machines.spec.ts` (docs shot tracked separately).
