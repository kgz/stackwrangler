# Public install (Docker image)

**Primary path for users who want to run the stack.** No `git clone`, no checkout-as-`$ROOT`, no `yarn` for the console.

Product CLI name: **stackwrangler** (`awsbox` remains a contributor shim in the repo).

## Modes

| | **Core Mode** (default `docker run`) | **Full Mode** (`up` + docker.sock) |
|--|--------------------------------------|-------------------------------------|
| Image role | Process supervisor: LocalEmu + console nginx in one container | Compose driver on host Docker (`compose.release.yml`) |
| First run | `-p 4566:4566 -p 3000:3000` — no sock, no `--network host`, no `~/.aws` | `--network host` + sock + optional `~/.aws` / `~/.stackwrangler` |
| State | Ephemeral `/data` in container; `-v …:/data` to persist | `~/.stackwrangler` + named volumes |
| AWS creds | Env-only (`AWS_ENDPOINT_URL` + keys); `init-profile` / `env` opt-in | Opt-in profile `local` when `~/.aws` is mounted |
| Sidecars | Off — **no** RDS/SFTP/ECR/Lambda-Docker parity claim | SeaweedFS, ECR, Transfer SFTP, RDS Docker, Lambda Docker |
| CI | `services:` / [`docker-compose.core.yml`](../docker-compose.core.yml) | DinD / sock optional |

`IAM_ENFORCEMENT=1` is on in both modes.

## Prerequisites

- [Docker Engine](https://docs.docker.com/engine/install/) (Compose v2 for Full Mode / the thin host CLI)
- [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)

## Core Mode (recommended first run)

Floci / LocalStack-shaped one-liner — publish ports, set endpoint env, go:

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

Or print the same exports from the image:

```bash
eval "$(docker run --rm ghcr.io/kgz/stackwrangler:latest env)"
```

Persist LocalEmu state with `-v "$HOME/.stackwrangler:/data"`. **No** host `~/.aws` write unless you opt in:

```bash
docker run --rm \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:latest init-profile
```

Pin a cut: `:vX.Y.Z` instead of `:latest`.

### Core Mode limits (honest)

Core Mode does **not** start SeaweedFS, ECR registry, Transfer SFTP, or Docker-backed RDS / Lambda / EC2. Control-plane APIs for those services may still answer on `:4566`; dataplane sidecars need **Full Mode**. See [Completeness](../docs-site/guide/completeness.md).

### CI (`services:` / compose)

GitHub Actions-shaped swap from Floci / LocalStack workflows:

```yaml
services:
  stackwrangler:
    image: ghcr.io/kgz/stackwrangler:latest
    ports:
      - 4566:4566
      - 3000:3000
env:
  AWS_ENDPOINT_URL: http://localhost:4566
  AWS_ACCESS_KEY_ID: stackwrangler
  AWS_SECRET_ACCESS_KEY: stackwranglerstackwrangler
  AWS_DEFAULT_REGION: us-east-1
```

Repo example: [`docker-compose.core.yml`](../docker-compose.core.yml).

## Full Mode (sidecars)

Use when you need RDS Docker, Transfer SFTP, ECR push/pull, Lambda Docker invoke, or SeaweedFS parity.

### One-liner (`docker run … up`)

```bash
mkdir -p ~/.stackwrangler ~/.aws
docker pull ghcr.io/kgz/stackwrangler:latest
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:latest up
```

That `up` brings APIs **and** the baked console via Compose on the **host** engine — open <http://127.0.0.1:3000>. Org-path S3 + LocalEmu on `:4566` (SeaweedFS `:8333` optional parity). Profile `local` is written when `~/.aws` is mounted.

**Host file ownership (Linux):** create `~/.stackwrangler` and `~/.aws` on the host first (as yourself), then bind-mount them. The orchestrator runs as root inside the container so it can talk to the Docker socket, but after `up` it chowns the files it wrote (`.env`, `README.txt`, `~/.aws/config`, `~/.aws/credentials`) to the **owner of those mount directories** — so you can edit them without `sudo`. Credentials are tightened to mode `0600`. Do not run the one-liner as root on the host; a root-owned home mount stays root-owned by design.

Pin a product cut (sibling LocalEmu/console/ECR images use the same tag):

```bash
docker pull ghcr.io/kgz/stackwrangler:v0.0.2
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/.stackwrangler:/data" \
  -v "$HOME/.aws:/root/.aws" \
  ghcr.io/kgz/stackwrangler:v0.0.2 up
```

### Thin host CLI (release asset)

After a product tag has a GitHub Release (and publish-images uploaded the asset):

```bash
curl -fsSL -o stackwrangler \
  "https://github.com/kgz/stackwrangler/releases/latest/download/stackwrangler"
chmod +x stackwrangler
./stackwrangler up
./stackwrangler status
./stackwrangler console   # prints URL; console is already a compose service
```

Override image / data dir:

```bash
export STACKWRANGLER_IMAGE=ghcr.io/kgz/stackwrangler:v0.0.2
export STACKWRANGLER_HOME=$HOME/.stackwrangler
./stackwrangler up
```

### Full Mode layout notes

| Approach | Verdict |
|----------|---------|
| **Core Mode** (default `docker run`) | LocalEmu + console in one container — first-run / CI without sock |
| **Compose-in-container / DinD** | Rejected for Full Mode — nested daemon breaks Lambda/EC2 backends |
| **Host-Docker orchestrator** (Full Mode `up`) | Mounts `/var/run/docker.sock`, runs Compose on the **host** engine, pulls sibling images |

Honest Full Mode limits:

- **Host Docker Engine required** (Compose v2). Socket mount — treat like any privileged local-dev tool.
- **`--network host`** — health checks to published `127.0.0.1` ports on Linux. Docker Desktop / non-Linux may need a different publish path (separate Desktop docs).
- **Org-path S3** is LocalEmu `:4566`. SeaweedFS `:8333` is optional parity only ([s3-backends.md](s3-backends.md)).
- **Test vs dev mode** — contributor CLI: `./bin/stackwrangler up --test` (default) or `up --dev` · [dev-mode.md](dev-mode.md).
- Console bakes default credentials (`stackwrangler` / `stackwranglerstackwrangler`).
- **Linux docker CLI inside LocalEmu** — contributor compose bind-mounts `${STACKWRANGLER_DOCKER_CLI:-/usr/bin/docker}`. Docker Desktop host CLI will **not** run inside Linux LocalEmu — point `STACKWRANGLER_DOCKER_CLI` at a static Linux `docker` binary.

## First-run config (Full Mode)

On first `up`, the orchestrator copies defaults into `$STACKWRANGLER_HOME/.env` (same knobs as `.env.example`: ports, keys, region, account ids). Those files (and profile `local` under `~/.aws`) are left owned by the bind-mount user so you can edit `~/.stackwrangler/.env` and add other AWS profiles without `sudo` ([#746](https://github.com/kgz/stackwrangler/issues/746)).

| Knob | Default | Notes |
|------|---------|--------|
| `STACKWRANGLER_S3_HOST_PORT` | `8333` | SeaweedFS |
| `STACKWRANGLER_LOCALEMU_HOST_PORT` | `4566` | LocalEmu gateway |
| `STACKWRANGLER_CONSOLE_HOST_PORT` | `3000` | nginx console |
| `STACKWRANGLER_ECR_HOST_PORT` | `5000` | distribution registry |
| `STACKWRANGLER_ECR_HOSTNAME_IMAGE` | `ghcr.io/kgz/stackwrangler-ecr-hostname:latest` | TLS edge for `repositoryUri` docker push (#218) |
| `STACKWRANGLER_ECR_HOSTNAME_SUBNET` | `10.254.218.0/24` | bridge network for that edge. Kept outside Docker's default pools; `up` stops and names the network if another one overlaps (#750) |
| `STACKWRANGLER_ECR_HOSTNAME_IP` | host `.10` of the subnet | fixed bridge IP for that edge (avoid host `:443`). Follows the subnet unless set |
| `STACKWRANGLER_SFTP_HOST_PORT` | `2222` | Transfer native SFTP |
| `STACKWRANGLER_ACCESS_KEY` / `SECRET_KEY` | product defaults | also written into profile `local` |

Edit `~/.stackwrangler/.env`, then `stackwrangler down && stackwrangler up` (recreate). No git checkout for overrides.

Patches for LocalEmu are **baked into** `ghcr.io/kgz/stackwrangler-localemu` (and into Core Mode `:latest`) — you do not mount `localemu-patches/` on the public path. Contributor checkouts still use bind mounts via root `docker-compose.yml`.

## Upgrade

```bash
docker pull ghcr.io/kgz/stackwrangler:latest
# Full Mode also pulls siblings:
docker pull ghcr.io/kgz/stackwrangler-localemu:latest
docker pull ghcr.io/kgz/stackwrangler-console:latest
docker pull ghcr.io/kgz/stackwrangler-ecr:latest
# or: pin :vX.Y.Z and STACKWRANGLER_IMAGE_TAG=vX.Y.Z
./stackwrangler up
```

Prefer digest pins for production-like machines (`docker buildx imagetools inspect ghcr.io/kgz/stackwrangler:vX.Y.Z`). Channels: `latest` (moving) and `vX.Y.Z` (release).

## Teardown

Core Mode:

```bash
docker rm -f stackwrangler
```

Full Mode:

```bash
./stackwrangler down                 # stop containers; keep volumes + profile
./stackwrangler down -v              # also delete named volumes (state wipe)
./stackwrangler down --remove-profile -v
```

Or the same args via `docker run … ghcr.io/kgz/stackwrangler:latest down -v`.

## Images (GHCR)

| Image | Role |
|-------|------|
| `ghcr.io/kgz/stackwrangler` | **Core Mode** default + Full Mode `up` / compose driver |
| `ghcr.io/kgz/stackwrangler-localemu` | LocalEmu + baked patches (Full Mode compose) |
| `ghcr.io/kgz/stackwrangler-console` | Static Vite build + nginx `/aws-iam` proxy (Full Mode) |
| `ghcr.io/kgz/stackwrangler-ecr` | `registry:2` + ECR notify config |
| `ghcr.io/kgz/stackwrangler-ecr-hostname` | TLS `:443` → registry for `repositoryUri` hostnames (#218) |

Published by [`.github/workflows/publish-images.yml`](../.github/workflows/publish-images.yml) on `v*.*.*` tags (and `workflow_dispatch`).

**Release ordering:** `bin/release-tag.sh` creates the GitHub Release **before** pushing the git tag, so the workflow can upload `install/stackwrangler`. The workflow also polls / creates the release if missing (needs `contents: write`) and retries the asset upload — a bare `git push --tags` still gets the CLI asset.

## Local build (contributors / custom tags)

Public users should `docker pull ghcr.io/kgz/stackwrangler:latest` (or `:vX.Y.Z`). From a **contributor** checkout only when building a custom artifact:

```bash
./bin/build-release-images.sh --tag local
# Core Mode:
docker run -d --name sw-core -p 4566:4566 -p 3000:3000 stackwrangler:local
# Full Mode:
export STACKWRANGLER_IMAGE=stackwrangler:local
export STACKWRANGLER_LOCAL_IMAGES=1
export STACKWRANGLER_LOCALEMU_IMAGE=stackwrangler-localemu:local
export STACKWRANGLER_CONSOLE_IMAGE=stackwrangler-console:local
export STACKWRANGLER_ECR_IMAGE=stackwrangler-ecr:local
export STACKWRANGLER_ECR_HOSTNAME_IMAGE=stackwrangler-ecr-hostname:local
export STACKWRANGLER_ECR_HOST_PORT=5050
export COMPOSE_PROJECT_NAME=stackwrangler-local
./install/stackwrangler up
```

Cold-machine check: Docker installed, **no** clone of this repo on the machine under test — only the built/pulled images + optional `install/stackwrangler` script.

## Limits vs full checkout

| | Image path | Contributor clone |
|--|------------|-------------------|
| Start stack | Core Mode `docker run -p …` / Full Mode `up` | `./bin/stackwrangler up` |
| Console | Baked nginx (`:3000`) | `./bin/stackwrangler console` (Vite) |
| LocalEmu patches | Baked in image | Live bind mounts |
| Smokes / OpenSpec / OD | Not shipped | Repo `smokes/`, `openspec/`, `design/` |
| `stackwrangler sls` / mirror | Not in image CLI | Checkout CLI |

## Related

- Root [README](../README.md) — newcomers pointed here first
- [CONTRIBUTING](../CONTRIBUTING.md) — clone path for development
- [public-release.md](public-release.md) — visibility flip (separate)
