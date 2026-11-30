# SQS console create / detail

Console **Create queue** (`/sqs/create`) calls LocalEmu `CreateQueue` (Standard or FIFO). Queue detail at `/sqs/queues/:name` shows attributes; **Send and receive messages** opens the send/receive surface (#548 / #627).

**Status:** shipped

## Sequence

1. Open `/sqs` → **Create queue** (`/sqs/create`).
2. Set name (+ type / FIFO options) → submit → detail at `/sqs/queues/:name`.
3. **Send and receive messages** for `SendMessage` / `ReceiveMessage` / purge.
4. CLI: `./smokes/messaging/sqs-smoke.sh` and `./smokes/messaging/sqs-authz-smoke.sh`.

## Prove it

```bash
./smokes/messaging/sqs-smoke.sh
./smokes/messaging/sqs-authz-smoke.sh
cd console && yarn playwright test e2e/sqs-queues.spec.ts
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · SQS · [sqs.md](https://github.com/kgz/stackwrangler/blob/main/docs/sqs.md).

## Console

![Queues](/assets/console/sqs-queues.png)

![Create queue](/assets/console/sqs-create-queue.png)

![Queue detail](/assets/console/sqs-queue-detail.png)

Seed detail with `docs-demo-sqs-625`, then `./bin/docs-capture.sh` (console on `http://127.0.0.1:3000`).
