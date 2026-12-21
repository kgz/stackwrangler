# StackWrangler

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/kgz/stackwrangler)](https://github.com/kgz/stackwrangler/releases/latest)
[![parity-free](https://github.com/kgz/stackwrangler/actions/workflows/parity-free.yml/badge.svg)](https://github.com/kgz/stackwrangler/actions/workflows/parity-free.yml)
[![Docs](https://img.shields.io/badge/docs-stackwrangler.dev-0B6E4F)](https://stackwrangler.dev/)
[![GHCR](https://img.shields.io/badge/GHCR-stackwrangler-blue?logo=github)](https://github.com/kgz/stackwrangler/pkgs/container/stackwrangler)

**Not affiliated with Amazon Web Services.** Independent open-source tooling to develop and test AWS-shaped stacks locally, then deploy to real AWS. Not an AWS product and not a hosted substitute for AWS.

One **local AWS-shaped account** — real APIs, a local console, and IaC against profile `local`. Learn and stage without a cloud bill.

**Most local stacks default-allow IAM** (wrong policies still “work”). StackWrangler does not: **`IAM_ENFORCEMENT=1`** — authz **denies** like AWS when the policy is wrong, then the same tools promote to a real account.

**IaC verification sandbox** for OpenTofu / Terraform (and CDK / SAM / Serverless) — console and clients included — **not** a generic LocalStack clone. [Compare](docs-site/guide/compare/) · [Use case: OpenTofu → Expo + IAM](docs-site/guide/use-cases/opentofu-expo-iam.md)

North star: [docs/vision.md](docs/vision.md) · Docs: [docs-site/](docs-site/) → [stackwrangler.dev](https://stackwrangler.dev/) · Status: [docs/status.md](docs/status.md) · [LICENSE](LICENSE) (MIT) · [THIRD_PARTY.md](THIRD_PARTY.md)

## Console

Live local console (grey rose chrome) — same account as CLI and IaC.

![Architecture map with auto-detected reachability findings](docs/assets/console/architecture-map.png)

**Architecture map** — your local account drawn live, with networking mistakes flagged for you (fake-public subnets, NAT blackholes, SG mismatches, NLB loopback, cross-zone blackholes) and a Trace Path that stops at the hop that blocks. No scan to run. [Details](docs-site/guide/architecture-map.md)

![S3 buckets in the StackWrangler console](docs/assets/console/home-s3-buckets.png)

![Lambda functions](docs/assets/console/lambda-functions.png)

![CloudFormation stacks](docs/assets/console/cloudformation-stacks.png)

## Features

- **Architecture map + auto-detected errors** — live topology of the local account; flags fake-public subnets, NAT blackholes, target-SG mismatches, NLB self-connection and cross-zone blackholes as badges, plus **Trace Path** (pick A → B, see the hop that blocks) · [docs](docs-site/guide/architecture-map.md)
- **Authz that denies (not default-allow)** — `IAM_ENFORCEMENT=1`; missing/wrong policies get `AccessDenied` locally, same as AWS
- **One local account** — CLI (`aws --profile local`), console, and Terraform / CDK / SAM / Serverless hit the same endpoints
- **Fully working bar** — create → configure → traffic or data moves → you can see it. Control-plane stubs stay labelled stubs (no catalogue theatre)
- **Honest depth** — Working / Partial / Sidecar / Backlog are first-class; see [docs/status.md](docs/status.md)
- **API call log** — per-workload CloudTrail-lite (`GET /_awsl/calls`, console `/cloudtrail`, test asserts) · [#194](https://github.com/kgz/stackwrangler/issues/194)
- **Local → real AWS** — stage here, then point the same tooling at a real account

Built on **LocalEmu** (not LocalStack Community — we need IAM enforcement) plus sidecars: **SeaweedFS** (optional S3 parity only), **distribution/registry** (ECR-shaped push/pull), **atmoz/sftp** (Transfer dataplane). Org-path S3 (console, `aws --profile local`, Transfer / Lambda / IaC) is **LocalEmu** on `:4566` ([docs/s3-backends.md](docs/s3-backends.md)).

## Install (Docker only — no git)

**This is the primary public path.** Full detail: [docs/docker-install.md](docs/docker-install.md).

### Core Mode (recommended)

No `--network host`, no docker.sock, no `~/.aws` mutation:

```bash
docker pull ghcr.io/kgz/stackwrangler:latest
docker run -d --name stackwrangler \
  -p 4566:4566 -p 3000:3000 \
  ghcr.io/kgz/stackwrangler:latest

export AWS_ENDPOINT_URL=http://localhost:4566
export AWS_ACCESS_KEY_ID=stackwrangler
export AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler
export AWS_DEFAULT_REGION=us-east-1

aws sts get-caller-identity
aws s3 ls
# console: http://localhost:3000
```

`IAM_ENFORCEMENT=1` is on. Core Mode does **not** claim RDS/SFTP/ECR/Lambda-Docker parity — use Full Mode for sidecars.

### Full Mode (sidecars)

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:latest
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:latest up
```

Upgrade / teardown / CI `services:` / limits: [docs/docker-install.md](docs/docker-install.md).

Optional thin CLI (GitHub Release asset `stackwrangler`): Full Mode `up` / `down` / `status` without typing `docker run`.

Contributor clone path: `./bin/stackwrangler up` copies `.env.example` → `.env` on first run. Defaults: access key `stackwrangler`, secret `stackwranglerstackwrangler`, profile `local`. Tear down with `./bin/stackwrangler down` (add `--remove-profile` to drop the profile). Modes: `up --test` (default, ephemeral) or `up --dev` (persistent); `reset` wipes deliberately — [docs/dev-mode.md](docs/dev-mode.md).

| What | Where |
|------|--------|
| S3 (org path: console + env / `profile local` + IaC) | `http://localhost:4566` LocalEmu |
| SeaweedFS (optional parity — Full Mode) | `http://127.0.0.1:8333` |
| LocalEmu (IAM, Lambda, CFN, …) | `http://localhost:4566` |
| Transfer SFTP (native — Full Mode) | `127.0.0.1:2222` ([docs/transfer.md](docs/transfer.md)) |
| Console | `http://localhost:3000` |
| Creds | Env (`AWS_ENDPOINT_URL` + keys) or profile `local` (Full Mode / `init-profile`) |
| Mode | Core (default image) / Full (`up`) · contributor `test`/`dev` — [dev-mode.md](docs/dev-mode.md) |
| Config / data | Core: container `/data` · Full: `~/.stackwrangler` |

Images publish to GHCR on product tags (`vX.Y.Z`) and `:latest` (current latest: **v1.0.1**). Public path is `docker pull` / `docker run` only — no clone. Local image builds (`./bin/build-release-images.sh`) are for contributors; see [docs/docker-install.md](docs/docker-install.md).

## Contributors (git clone)

For patches, smokes, OpenSpec, and Open Design — not required to run or upgrade the public image path:

```bash
git clone https://github.com/kgz/stackwrangler.git
cd stackwrangler
./bin/stackwrangler up
./bin/stackwrangler console   # Vite dev server on :3000
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Coming from older checkouts named `awsbox`: `./bin/awsbox` still shims to `stackwrangler`.

## Built for

Hosting-shaped paths such as **OpenTofu → VPC → Lambda / EC2 → SNS → Expo** with strict IAM and Secrets Manager — stage locally, then the same shape on real AWS. Details: [docs-site use case](docs-site/guide/use-cases/opentofu-expo-iam.md).

Org learning path (**Transfer → Lambda → S3 → ECS → RDS**, v0.1.0): hops are Partial today; chained example + E2E still landing — [docs/org-path.md](docs/org-path.md) · [docs-site](docs-site/guide/use-cases/org-path.md).

## Documentation

- [Docker install](docs/docker-install.md) — public path (start here)
- Public docs: **[stackwrangler.dev](https://stackwrangler.dev/)** ([docs-site/](docs-site/) source)
- Run docs locally: `cd docs-site && pnpm install && pnpm dev`
- [Compare](docs-site/guide/compare/) — vs LocalEmu, Moto, LocalStack, AWS Emulator, Floci/fakecloud, …
- [Use cases](docs-site/guide/use-cases/) — OpenTofu → Expo + IAM · [Prowler / Steampipe](docs-site/guide/use-cases/scanners-diagrammers.md) · [Org path](docs-site/guide/use-cases/org-path.md)
- [Org path](docs/org-path.md) — Transfer→…→RDS real vs stub (v0.1.0)
- [Vision](docs/vision.md) — north star (mirrored on the site)
- [Service status](docs/status.md) — Working / Partial matrix
- [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE) · third-party notices: [THIRD_PARTY.md](THIRD_PARTY.md)
