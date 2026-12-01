# SQS → Lambda (event source mapping)

Queue messages trigger a Lambda via an event source mapping (ESM). Happy path, DLQ redrive, batch failures, enable/disable, FIFO + MaximumConcurrency, reserved concurrency, credential refresh, and ESM IAM resource/condition keys are smoked.

**Status:** shipped

## Sequence

```mermaid
sequenceDiagram
  participant Q as SQS queue
  participant ESM as Event source mapping
  participant L as Lambda
  Q->>ESM: Poll
  ESM->>L: Invoke (batch)
  L-->>ESM: Success / partial failure
  ESM->>Q: Delete / redrive
```

1. Create queue + function + event source mapping.
2. Send message; function consumes; message deleted (or redriven on failure).
3. Sad paths: role without SQS, visibility < timeout, MaximumConcurrency < 2, post-create revoke, role delete → `LastProcessingResult`.

## Prove it

Needs `python3` + `boto3` for most scripts. Cred-refresh needs a short `AWSBOX_STS_ASSUME_ROLE_DURATION` and a LocalEmu recreate so the env is picked up.

```bash
# Happy path + DLQ redrive + authz / VT / MaximumConcurrency rejects
./smokes/lambda/sqs-lambda-dlq-smoke.sh

# ReportBatchItemFailures (partial batch, empty list, unknown id, no FunctionResponseTypes)
./smokes/lambda/sqs-lambda-batch-failures-smoke.sh

# Disable holds messages; re-enable drains; MessageRetentionPeriod drops expired
./smokes/lambda/sqs-lambda-esm-enable-smoke.sh

# PERSISTENCE=1 recreate: orphan mapping deletable / re-creatable · #717
./smokes/lambda/sqs-esm-persist-recreate-smoke.sh

# Past STS expiry + role-delete LastProcessingResult · #475
./smokes/lambda/sqs-lambda-esm-cred-refresh-smoke.sh

# FIFO ESM + ScalingConfig.MaximumConcurrency (in-group order) · #499
./smokes/lambda/sqs-lambda-fifo-esm-mc-smoke.sh

# Reserved concurrency + ESM MaximumConcurrency lower-wins · #453 #498
./smokes/lambda/lambda-reserved-concurrency-smoke.sh

# IAM: event-source-mapping ARN resource · #649
./smokes/security/lambda-esm-mapping-arn-smoke.sh

# IAM: lambda:FunctionArn on Update/Delete · #650
./smokes/security/lambda-esm-function-arn-smoke.sh
```

Related (not SQS→Lambda): Kinesis / DynamoDB stream ESM past STS expiry — `./smokes/lambda/stream-lambda-esm-cred-refresh-smoke.sh` · [#477](https://github.com/kgz/stackwrangler/issues/477). Lambda SendMessage via CreateQueue QueueUrl — `./smokes/lambda/sqs-lambda-queueurl-smoke.sh` · [#459](https://github.com/kgz/stackwrangler/issues/459).

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · SQS → Lambda rows. Paths: [test-paths](https://github.com/kgz/stackwrangler/blob/main/docs/test-paths.md) · ESM / event source.
