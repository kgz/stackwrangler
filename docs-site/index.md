---
layout: home
title: Local AWS emulator with IAM enforcement
description: Local AWS emulator with IAM that denies (AccessDenied). Test Terraform and OpenTofu locally, then deploy the same shape to real AWS.

hero:
  name: StackWrangler
  text: Local AWS emulator with IAM that denies
  tagline: A local AWS-shaped account — real APIs, a console, and IaC — with AccessDenied when the policy is wrong. Then deploy the same shape to real AWS. Not affiliated with Amazon Web Services.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Why
      link: /guide/why
    - theme: alt
      text: Compare
      link: /guide/compare/
    - theme: alt
      text: Use cases
      link: /guide/use-cases/
    - theme: alt
      text: GitHub
      link: https://github.com/kgz/stackwrangler
  badge:
    text: v1.0.1
    link: /guide/changelog
    type: tip

features:
  - title: Architecture map + auto errors
    details: A live map of your local account that flags fake-public subnets, NAT blackholes, SG mismatches and LB loopbacks on its own — then traces a path hop by hop.
    link: /guide/architecture-map
    linkText: See the map
  - title: Not default-allow
    details: Most local stacks let bad IAM “succeed.” We run IAM_ENFORCEMENT=1 — AccessDenied when the policy is wrong, like AWS.
  - title: Authz that denies
    details: Workload principals and resource policies fail the same way as AWS — smokes and parity on deny paths, not a silent green.
  - title: Fully working bar
    details: Create → configure → traffic or data moves → you can see it in CLI and console. Control-plane stubs stay labelled stubs.
  - title: Honest depth map
    details: Working, Partial, Sidecar, and Backlog are first-class. We do not market create-* as shipped.
  - title: Local → real AWS
    details: Stage on StackWrangler, then point the same tooling at a real account. Independent OSS, MIT license.
  - title: One account surface
    details: Console, aws --profile local, and Terraform / CDK / SAM / Pulumi talk to the same local account.
---

<div class="sw-home-section">

## Quick example

Bring the account up, open the console, talk to it with the AWS CLI:

::: code-group

```bash [Bring up]
docker pull ghcr.io/kgz/stackwrangler:latest
docker run -d --name stackwrangler \
  -p 4566:4566 -p 3000:3000 \
  ghcr.io/kgz/stackwrangler:latest
# → http://localhost:3000
```

```bash [CLI]
export AWS_ENDPOINT_URL=http://localhost:4566
export AWS_ACCESS_KEY_ID=stackwrangler
export AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler
export AWS_DEFAULT_REGION=us-east-1
aws s3 ls
aws sts get-caller-identity
```

:::

::: tip Not default-allow
Most free emulators **default-allow** IAM. StackWrangler enforces (`IAM_ENFORCEMENT=1`) so bad policies fail locally — then harden with patches, console, and parity checks. **LocalEmu** is the engine; **StackWrangler** is the product. People looking for a LocalStack alternative with real IAM can start at [Compare](/guide/compare/). [Use cases](/guide/use-cases/) · not Cloudflare Wrangler.
:::

### Built for agents and scanners

| Hook | Why it matters |
|------|----------------|
| **AI coding agents** (Cursor, Claude Code, …) | Zero-credential local sandbox — agents can `tofu apply` / CLI against `AWS_ENDPOINT_URL` (or profile `local`) and catch **AccessDenied** hops before staging. |
| **Security & diagramming** | Point Prowler, Steampipe, and AWS diagrammers at `127.0.0.1:4566` without requesting read-all production IAM keys — [use case](/guide/use-cases/scanners-diagrammers). |

### Local console

Same account as profile `local`. Click a shot to enlarge.

<div class="sw-shot-strip">
  <figure>
    <img src="/assets/console/home-s3-buckets.png" alt="S3" />
    <figcaption>S3</figcaption>
  </figure>
  <figure>
    <img src="/assets/console/lambda-functions.png" alt="Lambda" />
    <figcaption>Lambda</figcaption>
  </figure>
  <figure>
    <img src="/assets/console/ecs-clusters.png" alt="ECS" />
    <figcaption>ECS</figcaption>
  </figure>
  <figure>
    <img src="/assets/console/api-call-log.png" alt="Call log" />
    <figcaption>Call log</figcaption>
  </figure>
</div>

[Console tour](/guide/console-tour) · [IAM deny](/guide/interactions/iam-deny)

## Why StackWrangler?

<div class="sw-why-grid">
  <div class="sw-why-card">
    <strong>Not default-allow</strong>
    <p>Missing IAM, wrong trust, or a hop that never moves data fails locally the same way it would on real AWS — AccessDenied on the laptop, not in prod.</p>
  </div>
  <div class="sw-why-card">
    <strong>Same tooling path</strong>
    <p>Stage with CLI, console, and IaC against profile <code>local</code>, then point the same shape at a real account.</p>
  </div>
  <div class="sw-why-card">
    <strong>Org-path first</strong>
    <p>Prefer deepening Transfer → Lambda → S3 → ECS → RDS over catalogue width of stub APIs.</p>
  </div>
  <div class="sw-why-card">
    <strong>Independent OSS</strong>
    <p>MIT-licensed. Not affiliated with Amazon Web Services. Not a hosted AWS substitute.</p>
  </div>
</div>

## How it compares

Compact slice — full write-ups under [Compare](/guide/compare/):

| | **StackWrangler** | **AWS Emulator** | **LocalStack** |
|--|-------------------|------------------|----------------|
| **IAM at apply time** | `IAM_ENFORCEMENT=1` — wrong workload / resource policies **AccessDenied** | [AWS docs](https://docs.aws.amazon.com/emulator/latest/userguide/security.html): does not evaluate IAM the way AWS does; do not use it to test security | Community archived 2026; current product is account-gated. Confirm IAM on the plan you use |
| **Local console UI** | Console on `127.0.0.1:3000`, same account as CLI | No graphical console | Console varies by product tier |
| **Depth strategy** | Org-path depth + honest Working / Partial / Stub | Broad API surface for shape checks | Catalogue width; Pro-gated depth |

Named pages: [vs AWS Emulator](/guide/compare/vs-aws-emulator) · [vs LocalStack](/guide/compare/vs-localstack) · [vs LocalEmu](/guide/compare/vs-localemu).

Ready? [Getting Started](/guide/getting-started) · [Compare](/guide/compare/) · [Architecture](/guide/architecture) · [Fidelity](/guide/fidelity) · [Use cases](/guide/use-cases/) · [Completeness](/guide/completeness)

Docs also run locally: `cd docs-site && pnpm install && pnpm dev` → [docs-site README](https://github.com/kgz/stackwrangler/blob/main/docs-site/README.md). Hosted: [stackwrangler.dev](https://stackwrangler.dev/).

</div>
