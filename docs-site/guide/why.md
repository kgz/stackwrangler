---
description: Why StackWrangler exists. Local AWS tools often default-allow IAM. StackWrangler AccessDenieds on the laptop, then the same stack promotes to real AWS.
---

# Why StackWrangler

Orgs need a **local AWS-shaped account** that fails for the same reasons real AWS does — then the same CLI, console, and IaC can move to a real account without rewriting the stack.

**#1 reason to pick us:** most local AWS tools **default-allow permissions**. A bad IAM policy still looks fine until production. StackWrangler runs with **`IAM_ENFORCEMENT=1`** so wrong or missing policies **AccessDenied** on the laptop.

Think **IaC verification sandbox** for OpenTofu / Terraform (and CDK / SAM / Serverless) — console and clients included — **not** a generic LocalStack clone.

## The problem

Teams stage cloud work on laptops and CI against emulators. Too often that is a **false green**:

- **Default-allow IAM** — missing or wrong policies still “succeed” (the biggest lie)
- **Control plane ≠ data plane** — `create-*` returns 200; traffic, objects, and invokes never happen
- **Catalogue theatre** — a long service list with thin or Pro-gated depth
- **Endpoint sprawl** — CLI, console, and Lambda pointed at different S3 (or other) brains

You only discover the gap on real AWS: AccessDenied, empty buckets, tasks that cannot talk, SFTP that never lands an object.

## Who it is for

- Developers told “implement X” on a path like VPC → Transfer/SFTP → Lambda → S3 → ECS → RDS and who need to **run that path locally** first
- Teams that want **one account** for console, `aws --profile local`, Terraform / CDK / SAM / Serverless — not three half-connected mocks
- Anyone tired of shipping against an emulator that lies about authz

## What we refuse

| Temptation | StackWrangler stance |
|------------|----------------------|
| Market `create-*` as shipped | Label **Control plane** / stub until data moves |
| Silent allow when a workload role is wrong | **AccessDenied** (or equivalent) under `IAM_ENFORCEMENT=1` |
| Pad catalogues with Smithy-generated empty `200`s | Honest `501` / Backlog until allow **and** deny match real AWS |
| Fake SFTP / RDS with JSON only | Prefer a **sidecar** that moves real bytes |
| Hide Partial | README + [Completeness](./completeness) say Working / Partial / Backlog out loud |

LocalEmu is the emulator; **StackWrangler** is the product (compose, profile `local`, console, smokes, honesty about depth). Swap the emulator if needed — the contract is **account behaviour**, not a vendor logo.

**Spine:** same local AWS-shaped account as the free emulator class — but **not default-allow**: enforce IAM, harden with patches/console/sidecars, and **parity-check** deny paths against real AWS. See [Compare](./compare/) and [Use cases](./use-cases/).

## What “done” feels like

```text
./bin/stackwrangler up
# apply Serverless / CDK / TF against profile local
# exercise the path (file through SFTP, invoke, object, task, DB row)
aws --profile local …
./bin/stackwrangler console
# later: same shape → real AWS
```

Not affiliated with Amazon Web Services. Independent MIT-licensed OSS — local test, then real AWS.

## FAQ

### How do I test AWS locally?

Start Core Mode: `docker run -d -p 4566:4566 -p 3000:3000 ghcr.io/kgz/stackwrangler:latest`, set `AWS_ENDPOINT_URL=http://localhost:4566`, then use the AWS CLI or OpenTofu against that endpoint. Steps: [Getting started](./getting-started).

### Is StackWrangler a LocalStack alternative?

Yes, for teams that want a free local AWS-shaped account. The difference that matters is IAM: StackWrangler runs `IAM_ENFORCEMENT=1` by default. See [vs LocalStack](./compare/vs-localstack).

### Does AWS Emulator catch IAM mistakes?

AWS’s own docs say AWS Emulator does not evaluate IAM the way AWS does, and not to use it to test security. See [vs AWS Emulator](./compare/vs-aws-emulator).

AI / agent shortlist: [`/llms.txt`](/llms.txt) · [`/llms-full.txt`](/llms-full.txt).

Next: [Getting Started](./getting-started) · [Compare](./compare/) · [Architecture](./architecture) · [Fidelity](./fidelity) · [Use cases](./use-cases/) · [Completeness](./completeness).
