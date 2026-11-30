# DynamoDB put / get item

Create a table, `PutItem`, then `GetItem` the same key.

**Status:** shipped

## Sequence

```mermaid
sequenceDiagram
  participant Cli as CLI / SDK
  participant DDB as DynamoDB
  Cli->>DDB: CreateTable
  Cli->>DDB: PutItem
  Cli->>DDB: GetItem
```

1. Stack up; endpoint `http://127.0.0.1:4566` (`aws --profile local`).
2. `create-table` (hash key `pk`, `PAY_PER_REQUEST`); wait until `ACTIVE`.
3. `put-item` / `get-item` on that key.
4. Sad path: deny-user `dynamodb:PutItem` → AccessDenied.
5. Depth (GSI, UpdateItem, transactions, TTL, resource policy / SourceVpce): separate smokes below — do not treat every depth row as marketed without checking the matrix.

## Prove it

```bash
./smokes/data/dynamodb-smoke.sh
./smokes/data/dynamodb-authz-smoke.sh
# depth + resource policy (see matrix for per-row status)
./smokes/data/dynamodb-depth-smoke.sh
./smokes/data/dynamodb-resource-policy-smoke.sh
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · DynamoDB. Console tables list/create/detail: `console/e2e/dynamodb-tables.spec.ts` (no docs-site shot yet). Index `aws:ResourceTag` depth: [#307](https://github.com/kgz/stackwrangler/issues/307).
