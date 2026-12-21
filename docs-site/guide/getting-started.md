---
description: Start StackWrangler with Docker, open the local console on port 3000, and point the AWS CLI at localhost:4566.
---

# Getting Started

Bring up a local AWS-shaped account, open the console, and talk to it with the AWS CLI. This is the first run for a local AWS emulator with IAM enforcement.

**Not affiliated with Amazon Web Services.** StackWrangler is independent OSS: test locally, then deploy to real AWS. New here? Start with [Why](./why).

## Prerequisites

- Docker Engine
- AWS CLI v2

No git clone for the public path. Full reference: [docker-install.md](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md) in the repo.

## 1. Start Core Mode (Docker image)

No `--network host`, no docker.sock, no `~/.aws` mutation:

```bash
docker pull ghcr.io/kgz/stackwrangler:latest
docker run -d --name StackWrangler \
  -p 4566:4566 -p 3000:3000 \
  ghcr.io/kgz/stackwrangler:latest
```

Pin a cut with `:vX.Y.Z` (or a digest) instead of `:latest` — see [Changelog](./changelog) and [docker-install.md](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md).

`IAM_ENFORCEMENT=1` is on. Core Mode runs LocalEmu + the baked console in one container. It does **not** start RDS/SFTP/ECR/Lambda-Docker sidecars — use [Full Mode](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md#full-mode-sidecars) for those.

Tear down: `docker rm -f StackWrangler`.

::: tip Naming
**StackWrangler** is the product CLI and docs brand. **LocalEmu** is the emulator behind `:4566`. This is unrelated to Cloudflare’s Wrangler CLI.
:::

## 2. Open the console

Browse <http://localhost:3000> — already running (baked static console; no Vite).

Grey-rose chrome, same account as the CLI. Home opens on **S3 general purpose buckets** (LocalEmu):

![Console home — S3 buckets](/assets/console/home-s3-buckets.png)

## 3. Use the AWS CLI

```bash
export AWS_ENDPOINT_URL=http://localhost:4566
export AWS_ACCESS_KEY_ID=StackWrangler
export AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler
export AWS_DEFAULT_REGION=us-east-1

aws sts get-caller-identity
aws s3 ls
```

Or: `eval "$(docker run --rm ghcr.io/kgz/stackwrangler:latest env)"`. See [Concepts](./concepts).

## 4. Full Mode (sidecars) / teardown

Need Transfer SFTP, ECR, RDS Docker, or Lambda Docker? Use Full Mode (`up` + docker.sock) — [docker-install.md](https://github.com/kgz/stackwrangler/blob/main/docs/docker-install.md).

```bash
docker pull ghcr.io/kgz/stackwrangler:latest
docker rm -f StackWrangler
```

## Contributors only

Clone the repo when changing the product (smokes, patches, console source). See [CONTRIBUTING](https://github.com/kgz/stackwrangler/blob/main/CONTRIBUTING.md) — not required to run or upgrade.

## 5. Next

- [Compare](./compare/) — same as LocalEmu / Moto / LocalStack / real AWS, hardened how
- [Prowler / Steampipe](./use-cases/scanners-diagrammers) — existing scanners on `:4566` without prod read-all keys
- [Architecture](./architecture) — LocalEmu + patches + sidecars
- [Fidelity](./fidelity) — awkward topology / settings bar
- [Use case: OpenTofu → Expo + IAM](./use-cases/opentofu-expo-iam) — hero path
- [Use case: Org path (Transfer → … → RDS)](./use-cases/org-path) — v0.1.0 learning path (partial until E2E)
- [Vision](./vision) — what “fully working” means
- [Completeness](./completeness) — Working vs Partial vs stub
- [Console tour](./console-tour) — more screenshots of shipped surfaces
- Deep agent/dev notes stay in the repo under [`docs/`](https://github.com/kgz/stackwrangler/tree/main/docs)

### Docs site locally

```bash
cd docs-site
pnpm install
pnpm dev      # http://127.0.0.1:5173/
```

Hosted docs: https://stackwrangler.dev/
