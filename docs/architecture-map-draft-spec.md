# Architecture map — draft intent spec for agents

Local, read-by-agent view of a **draft** on the architecture map: what exists today (`current_baseline`), what the draft adds (`draft_delta`) and the rules the result must satisfy (`guardrail_requirements`). An agent (Cursor, Claude, …) pulls this JSON and writes the Terraform itself — **this feature generates no HCL** and never touches real AWS.

Tickets: [#932](https://github.com/kgz/stackwrangler/issues/932) (this spec) · canvas Draft Mode [#931](https://github.com/kgz/stackwrangler/issues/931) · agent tools [#933](https://github.com/kgz/stackwrangler/issues/933) · reconcile [#934](https://github.com/kgz/stackwrangler/issues/934). Parent doc: [architecture-map-org.md](architecture-map-org.md).

## Endpoint

Served by the console dev server (`./bin/stackwrangler console`, `http://127.0.0.1:3000`). LocalEmu only.

| Method | Path | Behaviour |
|--------|------|-----------|
| `GET` / `HEAD` | `/api/draft/spec` | The spec. **Empty** (`draft.active: false`, no baseline, delta or guardrails) when Draft Mode is off or nothing was pushed — LocalEmu is not queried. |
| `PUT` | `/api/draft/spec` | The canvas (or a script) pushes the current draft; needs `Content-Type: application/json`. `200` on success, `400` invalid JSON, `413` body over 1 MiB, `415` not JSON, `422` with `details[]` when the draft is malformed. |
| `DELETE` | `/api/draft/spec` | Clears the draft (Draft Mode turned off / discarded). `204`. |

The draft is held **in the console server process** — nothing is written to disk. Restarting the console clears it; the canvas re-pushes on change. Until Draft Mode lands ([#931](https://github.com/kgz/stackwrangler/issues/931)) use `PUT` directly:

```bash
curl -s http://127.0.0.1:3000/api/draft/spec                      # empty spec
curl -s -X PUT -H 'content-type: application/json' \
  --data @testdata/architecture-map/draft-spec.fixture.json \
  http://127.0.0.1:3000/api/draft/spec
curl -s http://127.0.0.1:3000/api/draft/spec | jq .draft_delta
curl -s -X DELETE http://127.0.0.1:3000/api/draft/spec
```

## Schema

- JSON Schema (response of `GET`): [`docs/schemas/architecture-map-draft-spec.schema.json`](schemas/architecture-map-draft-spec.schema.json)
- TypeScript types + validating parser for `PUT`: `console/src/lib/draftSpec.ts` (`DraftSpec`, `DraftIntent`)
- `schema_version` is `1`; fields are only ever added within a version.

| Block | Contents |
|-------|----------|
| `draft` | `active`, `name`, `updated_at` |
| `current_baseline` | `status` (`ok` / `unavailable` / `not-requested`), `fetched_at`, `resources[]` (map node `id`, `kind`, `label`, `arn`, `vpc_id`, `subnet_id`, `az`, `band`), `connections[]` (`from`, `to`, `relation`), `roles[]` (`id`, `name`, `arn`). Built from the same topology snapshot as `GET /_awsl/topology`; if LocalEmu is down the spec is still returned with `status: "unavailable"` and an `error`. |
| `draft_delta.added_resources[]` | `ref` (draft-local id), `kind`, `name`, optional `properties` (string / number / boolean) |
| `draft_delta.added_connections[]` | `id`, `from` / `to` (`{scope: "baseline" \| "draft", id}`), `relation` (`attach` \| `route` \| `traffic` \| `identity` \| `allow`), `suggested_actions[]` (e.g. `sqs:ReceiveMessage`) |
| `draft_delta.placement[]` | `ref`, `vpc_id`, `subnet_ids[]`, `az`, `band` |
| `guardrail_requirements[]` | `id`, `rule`, `severity` (`must` / `should`), `applies_to[]` kinds (empty = all), `description`. Built-in rules (`encryption-at-rest`, `no-hairpin`, `least-privilege-actions`, `subnet-placement`) plus any the draft pushes; a pushed rule with the same `id` replaces the built-in. |

`PUT` body = `name?`, `draft_delta`, `guardrail_requirements?` — `current_baseline` is always derived server-side. Connection ends with `scope: "draft"` and placement refs must name an `added_resources[].ref`.

## Example

`PUT` body ([fixture](../testdata/architecture-map/draft-spec.fixture.json)):

```json
{
  "name": "orders queue + worker",
  "draft_delta": {
    "added_resources": [
      { "ref": "d-queue", "kind": "sqs", "name": "orders-queue", "properties": { "fifo": false, "kms_managed": true } },
      { "ref": "d-worker", "kind": "ecs-service", "name": "orders-worker", "properties": { "desired_count": 2 } }
    ],
    "added_connections": [
      {
        "id": "c-worker-queue",
        "from": { "scope": "draft", "id": "d-worker" },
        "to": { "scope": "draft", "id": "d-queue" },
        "relation": "identity",
        "suggested_actions": ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
      },
      {
        "id": "c-worker-role",
        "from": { "scope": "draft", "id": "d-worker" },
        "to": { "scope": "baseline", "id": "role:task-role" },
        "relation": "attach",
        "suggested_actions": []
      }
    ],
    "placement": [
      { "ref": "d-worker", "vpc_id": "vpc-0a1b2c", "subnet_ids": ["subnet-private-a", "subnet-private-b"], "band": "app" }
    ]
  },
  "guardrail_requirements": [
    {
      "id": "dlq-required",
      "rule": "Every queue has a dead-letter queue",
      "severity": "should",
      "applies_to": ["sqs"],
      "description": "Attach a redrive policy with a DLQ and a sensible maxReceiveCount."
    }
  ]
}
```

`GET` response (baseline from [a fixture topology](../testdata/architecture-map/draft-spec-topology.fixture.json)):

```json
{
  "schema_version": 1,
  "generated_at": "2026-12-17T10:00:05.000Z",
  "draft": {
    "active": true,
    "name": "orders queue + worker",
    "updated_at": "2026-12-17T10:00:00.000Z"
  },
  "current_baseline": {
    "source": "topology-snapshot",
    "status": "ok",
    "fetched_at": "2026-12-17T00:00:00.000Z",
    "resources": [
      {
        "id": "vpc:vpc-0a1b2c",
        "kind": "vpc",
        "label": "main",
        "vpc_id": "vpc-0a1b2c"
      },
      {
        "id": "subnet:subnet-private-a",
        "kind": "subnet",
        "label": "private-a",
        "vpc_id": "vpc-0a1b2c",
        "az": "us-east-1a",
        "band": "app"
      },
      {
        "id": "role:task-role",
        "kind": "iam-role",
        "label": "task-role",
        "arn": "arn:aws:iam::000000000000:role/task-role",
        "band": "side"
      },
      {
        "id": "ec2:i-1",
        "kind": "ec2",
        "label": "bastion",
        "vpc_id": "vpc-0a1b2c",
        "az": "us-east-1a",
        "band": "public",
        "subnet_id": "subnet-private-a"
      }
    ],
    "connections": [
      {
        "from": "vpc:vpc-0a1b2c",
        "to": "subnet:subnet-private-a",
        "relation": "attach"
      }
    ],
    "roles": [
      {
        "id": "role:task-role",
        "name": "task-role",
        "arn": "arn:aws:iam::000000000000:role/task-role"
      }
    ]
  },
  "draft_delta": {
    "added_resources": [
      {
        "ref": "d-queue",
        "kind": "sqs",
        "name": "orders-queue",
        "properties": {
          "fifo": false,
          "kms_managed": true
        }
      },
      {
        "ref": "d-worker",
        "kind": "ecs-service",
        "name": "orders-worker",
        "properties": {
          "desired_count": 2
        }
      }
    ],
    "added_connections": [
      {
        "id": "c-worker-queue",
        "from": {
          "scope": "draft",
          "id": "d-worker"
        },
        "to": {
          "scope": "draft",
          "id": "d-queue"
        },
        "relation": "identity",
        "suggested_actions": [
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:GetQueueAttributes"
        ]
      },
      {
        "id": "c-worker-role",
        "from": {
          "scope": "draft",
          "id": "d-worker"
        },
        "to": {
          "scope": "baseline",
          "id": "role:task-role"
        },
        "relation": "attach",
        "suggested_actions": []
      }
    ],
    "placement": [
      {
        "ref": "d-worker",
        "vpc_id": "vpc-0a1b2c",
        "subnet_ids": [
          "subnet-private-a",
          "subnet-private-b"
        ],
        "band": "app"
      }
    ]
  },
  "guardrail_requirements": [
    {
      "id": "encryption-at-rest",
      "rule": "Storage resources are encrypted at rest",
      "severity": "must",
      "applies_to": [
        "s3",
        "rds",
        "sqs"
      ],
      "description": "S3 buckets, RDS instances and SQS queues enable server-side encryption."
    },
    {
      "id": "no-hairpin",
      "rule": "No target calls its own load balancer",
      "severity": "must",
      "applies_to": [
        "alb",
        "target-group",
        "ecs-service",
        "ec2"
      ],
      "description": "A target must not reach itself through the NLB/ALB it is registered behind (same-host hairpin / preserve_client_ip self-connection)."
    },
    {
      "id": "least-privilege-actions",
      "rule": "IAM grants only the suggested actions",
      "severity": "must",
      "applies_to": [
        "iam-role",
        "lambda",
        "ecs-service"
      ],
      "description": "Grant the actions listed in each connection’s suggested_actions on the specific resource ARN; no Action:* or Resource:*."
    },
    {
      "id": "subnet-placement",
      "rule": "Placement matches the draft",
      "severity": "should",
      "applies_to": [],
      "description": "Place each resource in the VPC / subnets / AZ named in draft_delta.placement; private tiers have no direct IGW route."
    },
    {
      "id": "dlq-required",
      "rule": "Every queue has a dead-letter queue",
      "severity": "should",
      "applies_to": [
        "sqs"
      ],
      "description": "Attach a redrive policy with a DLQ and a sensible maxReceiveCount."
    }
  ]
}
```

## Agent workflow

1. Human edits the draft on the canvas ([#931](https://github.com/kgz/stackwrangler/issues/931)); the canvas `PUT`s it.
2. Agent `GET`s `/api/draft/spec`, treats `current_baseline` as what already exists (import / reference, don't recreate) and `draft_delta` as the change to author in the project's own Terraform.
3. Agent satisfies every `guardrail_requirements` entry, applies against LocalEmu, then verifies with findings / Trace Path (siblings [#933](https://github.com/kgz/stackwrangler/issues/933), [#934](https://github.com/kgz/stackwrangler/issues/934)).

## Prove

```bash
./bin/architecture-map-draft-spec-smoke.sh   # parser + baseline + PUT → GET → DELETE round-trip; no LocalEmu
```

Validates every response against the shipped JSON Schema using fixtures under `testdata/architecture-map/`.

## Limits

- No canvas UI yet — Draft Mode is [#931](https://github.com/kgz/stackwrangler/issues/931); until then the draft comes from `PUT`.
- Dev server only (`yarn dev` / `./bin/stackwrangler console`); a static `vite preview` build has no `/api/draft/spec`.
- Single draft per console process; no auth (loopback-only, like `/_awsl/topology`). The route runs after Vite's own Host / CORS checks, so a request with a foreign `Host` (DNS rebinding) is refused with the same `403` as every other console path.
- With LocalEmu down or hung, `GET` of an active draft waits at most `STACKWRANGLER_TOPOLOGY_TIMEOUT_MS` (default `10000`) for the baseline, then answers `200` with `current_baseline.status: "unavailable"` and `error: "topology load timed out after …ms"`. `GET /_awsl/topology` shares the deadline and answers `502` with `code: "topology_timeout"` + `timeoutMs`. The next request starts a fresh load, so both recover as soon as LocalEmu answers again — no console restart ([#977](https://github.com/kgz/stackwrangler/issues/977)).
