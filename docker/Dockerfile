# Public :latest — Core Mode by default (LocalEmu + console in one container).
# Full Mode: pass `up` with host docker.sock (compose.release.yml siblings).
# Build after stackwrangler-localemu:<tag> (see bin/build-release-images.sh).
#
#   docker build -f docker/Dockerfile \
#     --build-arg LOCALEMU_IMAGE=stackwrangler-localemu:local \
#     --build-arg IMAGE_VERSION=local \
#     -t stackwrangler:local .

ARG LOCALEMU_IMAGE=stackwrangler-localemu:local
ARG IMAGE_VERSION=dev

# --- console static ---
FROM node:22-bookworm AS console-build
WORKDIR /repo
COPY console/package.json console/yarn.lock /repo/console/
WORKDIR /repo/console
RUN yarn install --frozen-lockfile
COPY console/ /repo/console/
COPY design/stackwrangler/ /repo/design/stackwrangler/
COPY design/stackwrangler-console/assets/ /repo/design/stackwrangler-console/assets/
ARG VITE_AWS_ACCESS_KEY_ID=stackwrangler
ARG VITE_AWS_SECRET_ACCESS_KEY=stackwranglerstackwrangler
ARG VITE_AWS_REGION=us-east-1
ARG VITE_AWS_ACCOUNT_ID=000000000000
ARG VITE_AWS_REGION_LABEL="US East (N. Virginia)"
ARG VITE_S3_ENDPOINT=/aws-iam
ARG VITE_IAM_ENDPOINT=/aws-iam
ARG VITE_IAM_PROXY_TARGET=http://127.0.0.1:4566
ENV VITE_AWS_ACCESS_KEY_ID=$VITE_AWS_ACCESS_KEY_ID \
	VITE_AWS_SECRET_ACCESS_KEY=$VITE_AWS_SECRET_ACCESS_KEY \
	VITE_AWS_REGION=$VITE_AWS_REGION \
	VITE_AWS_ACCOUNT_ID=$VITE_AWS_ACCOUNT_ID \
	VITE_AWS_REGION_LABEL=$VITE_AWS_REGION_LABEL \
	VITE_S3_ENDPOINT=$VITE_S3_ENDPOINT \
	VITE_IAM_ENDPOINT=$VITE_IAM_ENDPOINT \
	VITE_IAM_PROXY_TARGET=$VITE_IAM_PROXY_TARGET
RUN yarn build

# --- docker CLI (Full Mode compose driver) ---
FROM docker:27-cli AS docker-cli

# --- Core Mode runtime (patched LocalEmu + nginx console + docker CLI) ---
FROM ${LOCALEMU_IMAGE}
USER root

RUN apt-get update \
	&& apt-get install -y --no-install-recommends nginx ca-certificates curl \
	&& rm -rf /var/lib/apt/lists/* \
	&& rm -f /etc/nginx/sites-enabled/default \
	&& rm -f /etc/nginx/conf.d/default.conf

COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-compose \
	/usr/local/libexec/docker/cli-plugins/docker-compose
RUN mkdir -p /usr/local/libexec/docker/cli-plugins \
	&& ln -sf /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/bin/docker-compose \
	&& docker compose version >/dev/null

COPY --from=console-build /repo/console/dist /usr/share/nginx/html
COPY docker/nginx/core.conf /etc/nginx/conf.d/default.conf

# Persist mount point — LocalEmu state under /data when users pass -v …:/data
RUN mkdir -p /data/localemu /data/awsbox \
	&& rm -rf /var/lib/localemu \
	&& ln -s /data/localemu /var/lib/localemu \
	&& ln -sfn /data/awsbox /var/lib/awsbox \
	&& chown -R localemu:localemu /data

COPY .env.example /opt/stackwrangler/.env.example
COPY docker/compose.release.yml /opt/stackwrangler/docker/compose.release.yml
COPY bin/stackwrangler-env.sh /opt/stackwrangler/bin/stackwrangler-env.sh
COPY bin/stackwrangler-profile /opt/stackwrangler/bin/stackwrangler-profile
COPY bin/stackwrangler-wait-healthy.sh /opt/stackwrangler/bin/stackwrangler-wait-healthy.sh
COPY bin/stackwrangler-dev-apply-hook.sh /opt/stackwrangler/bin/stackwrangler-dev-apply-hook.sh
COPY docker/bin/stackwrangler-image /usr/local/bin/stackwrangler-full
COPY docker/bin/stackwrangler-core /usr/local/bin/stackwrangler-core
COPY docker/bin/stackwrangler-entrypoint /usr/local/bin/stackwrangler
RUN chmod +x \
	/usr/local/bin/stackwrangler \
	/usr/local/bin/stackwrangler-core \
	/usr/local/bin/stackwrangler-full \
	/opt/stackwrangler/bin/stackwrangler-profile

ARG IMAGE_VERSION=dev
RUN printf '%s\n' "$IMAGE_VERSION" >/opt/stackwrangler/IMAGE_VERSION

ENV STACKWRANGLER_OPT_ROOT=/opt/stackwrangler \
	STACKWRANGLER_DATA=/data \
	STACKWRANGLER_COMPOSE_FILE=/opt/stackwrangler/docker/compose.release.yml \
	COMPOSE_PROJECT_NAME=stackwrangler \
	IAM_ENFORCEMENT=1 \
	GATEWAY_LISTEN=0.0.0.0:4566 \
	RDS_DOCKER_BACKEND=0

EXPOSE 4566 3000
VOLUME ["/data"]
ENTRYPOINT ["/usr/local/bin/stackwrangler"]
CMD ["core"]
