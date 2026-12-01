#!/usr/bin/env bash
# Build public-path images locally (no GHCR push). For smoke / pre-release.
# Usage: ./bin/build-release-images.sh [--tag local]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TAG=local
while [[ $# -gt 0 ]]; do
	case "$1" in
	--tag)
		TAG="${2:?}"
		shift 2
		;;
	*)
		echo "unknown arg: $1" >&2
		exit 1
		;;
	esac
done

DIGEST="$(grep -E '^sha256:[0-9a-f]{64}$' localemu-patches/IMAGE_DIGEST | tail -n1)"
[[ -n "$DIGEST" ]] || {
	echo "error: localemu-patches/IMAGE_DIGEST missing" >&2
	exit 1
}

echo "building stackwrangler-localemu:${TAG} (from localemu@${DIGEST})"
docker build \
	-f docker/Dockerfile.localemu \
	--build-arg "LOCALEMU_DIGEST=${DIGEST}" \
	-t "stackwrangler-localemu:${TAG}" \
	.

echo "building stackwrangler-ecr:${TAG}"
docker build -f docker/Dockerfile.ecr -t "stackwrangler-ecr:${TAG}" .

echo "building stackwrangler-ecr-hostname:${TAG}"
docker build -f docker/Dockerfile.ecr-hostname -t "stackwrangler-ecr-hostname:${TAG}" .

echo "building stackwrangler-console:${TAG}"
docker build -f docker/Dockerfile.console -t "stackwrangler-console:${TAG}" .

echo "building stackwrangler:${TAG} (Core Mode + Full Mode up)"
docker build \
	-f docker/Dockerfile \
	--build-arg "LOCALEMU_IMAGE=stackwrangler-localemu:${TAG}" \
	--build-arg "IMAGE_VERSION=${TAG}" \
	-t "stackwrangler:${TAG}" \
	.

cat <<EOF

Built:
  stackwrangler:${TAG}              # Core Mode default; Full Mode via \`up\`
  stackwrangler-localemu:${TAG}
  stackwrangler-console:${TAG}
  stackwrangler-ecr:${TAG}
  stackwrangler-ecr-hostname:${TAG}

Core Mode smoke:
  docker run -d --name sw-core -p 14566:4566 -p 13000:3000 stackwrangler:${TAG}
  AWS_ENDPOINT_URL=http://127.0.0.1:14566 AWS_ACCESS_KEY_ID=stackwrangler \\
    AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler AWS_DEFAULT_REGION=us-east-1 \\
    aws sts get-caller-identity
  curl -sf -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:13000/
  docker rm -f sw-core

Full Mode smoke (example — alternate ECR port if :5000 is busy):
  export STACKWRANGLER_IMAGE=stackwrangler:${TAG}
  export STACKWRANGLER_LOCAL_IMAGES=1
  export STACKWRANGLER_LOCALEMU_IMAGE=stackwrangler-localemu:${TAG}
  export STACKWRANGLER_CONSOLE_IMAGE=stackwrangler-console:${TAG}
  export STACKWRANGLER_ECR_IMAGE=stackwrangler-ecr:${TAG}
  export STACKWRANGLER_ECR_HOSTNAME_IMAGE=stackwrangler-ecr-hostname:${TAG}
  export STACKWRANGLER_ECR_HOST_PORT=5050
  export COMPOSE_PROJECT_NAME=stackwrangler-local
  ./install/stackwrangler up
  ./install/stackwrangler down -v

EOF
