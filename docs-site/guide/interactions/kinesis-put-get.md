# Kinesis put / get records

Create a data stream, `PutRecord`, then read the payload back with a shard iterator.

**Status:** shipped

## Sequence

```mermaid
sequenceDiagram
  participant Cli as CLI / SDK
  participant Kin as Kinesis
  Cli->>Kin: CreateStream
  Cli->>Kin: PutRecord
  Cli->>Kin: GetShardIterator + GetRecords
```

1. Stack up; endpoint `http://127.0.0.1:4566` (`aws --profile local`).
2. `create-stream` (shard count 1); wait until `ACTIVE`.
3. `put-record` with a partition key + payload.
4. `get-shard-iterator` (`TRIM_HORIZON`) → `get-records` until the payload appears.
5. Sad path: deny-user `kinesis:PutRecord` → AccessDenied.

## Prove it

```bash
./smokes/messaging/kinesis-smoke.sh
./smokes/messaging/kinesis-authz-smoke.sh
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · Kinesis. Console list/create/detail/delete and put/retention/encryption/tags: `console/e2e/kinesis-streams.spec.ts` (no docs-site shot yet).
