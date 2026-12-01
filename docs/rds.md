# RDS (local)

LocalEmu `rds` with **`RDS_DOCKER_BACKEND=1`** starts a real Postgres or MySQL container via Docker.

```bash
./bin/stackwrangler up --force
./smokes/data/rds-smoke.sh          # Postgres
./smokes/data/rds-mysql-smoke.sh    # MySQL instance + Aurora MySQL cluster
./smokes/data/rds-aurora-mysql-failover-smoke.sh # FailoverDBCluster promote + stable cluster endpoint (#225, #827)
./smokes/data/rds-aurora-mysql-failover-persist-smoke.sh # failover + PERSISTENCE recreate (#839)
./smokes/data/rds-aurora-mysql-multi-reader-failover-smoke.sh # sibling repoint (#820)
./smokes/data/rds-aurora-mysql-reader-endpoint-smoke.sh # ReaderEndpoint → readers (#845)
./smokes/data/rds-mysql-persist-recreate-smoke.sh       # MySQL SQL after PERSISTENCE recreate (#743)
./smokes/data/rds-aurora-mysql-persist-recreate-smoke.sh # Aurora writer+reader after recreate (#743)
./smokes/data/rds-parameter-group-smoke.sh  # param group Source + TF converge
./smokes/data/rds-param-groups-smoke.sh # DB / cluster parameter groups → container
./smokes/data/rds-tf-create-describe-smoke.sh  # Create→Describe bound (#718)
./smokes/data/rds-mysql-tls-smoke.sh # MySQL TLS VERIFY_IDENTITY + rds-ca.pem (#765)
./smokes/data/rds-endpoint-resolvable-smoke.sh # Describe Address from container + host ns (#846)
./smokes/data/rds-mysql-tls-container-smoke.sh # same, from a container by host.docker.internal / container name / alias (#835)
```

Keep resources: `STACKWRANGLER_RDS_KEEP=1 ./smokes/data/rds-mysql-smoke.sh`

Needs host `psql` (Postgres smoke) or `mysql` (MySQL / Aurora smokes).

## What works

- `create-db-instance` / `describe-db-instances` / `delete-db-instance` for `postgres` and `mysql`
- **Delete removes data volumes** ([#844](https://github.com/kgz/stackwrangler/issues/844)): `delete-db-instance` / `delete-db-cluster` (with `--skip-final-snapshot`) remove `localemu-rds-<id>-data` Docker volumes in both `--test` and `--dev`. Persist recreate still keeps volumes across raw `docker rm` of sidecars. Prove: `./smokes/data/rds-delete-volume-cleanup-smoke.sh`
- **Stable host ports** ([#705](https://github.com/kgz/stackwrangler/issues/705)): `Endpoint.Port` is the published host port. Pass `--port 3306` (or tag `stackwrangler:host-port=3306`) to pin it when free; otherwise the first assigned port is kept for the life of the instance (reboot, LocalEmu restart, persistence recreate). A taken port returns `InvalidParameterValue` with a clear message. Console detail shows the same port from `describe-db-instances`. With `PERSISTENCE=1`, host port + master creds are also saved under the LocalEmu state dir so a volume recreate after `docker rm` keeps the same publish port. Prove Postgres restart + recreate with `./smokes/data/rds-host-port-restart-persist-smoke.sh`. MySQL / Aurora MySQL SQL + endpoints after recreate: `./smokes/data/rds-mysql-persist-recreate-smoke.sh` and `./smokes/data/rds-aurora-mysql-persist-recreate-smoke.sh` ([#743](https://github.com/kgz/stackwrangler/issues/743)).
- **Dev restart policy** ([#763](https://github.com/kgz/stackwrangler/issues/763)): under `PERSISTENCE=1` (`up --dev`), `localemu-rds-*` containers get Docker `restart: unless-stopped` so they return after a host/Docker reboot with the core stack. Ephemeral / `--test` keeps `no`.
- `create-db-cluster` for `aurora-mysql`: writer container, cluster endpoint on `host.docker.internal:<host-port>` (cluster `--port` / tag pins the **writer** publish port)
- Further `create-db-instance --db-cluster-identifier` adds a **reader**. Readers get their **own** stable host port (pin with `--port` / tag on that instance). The cluster `ReaderEndpoint` hostname matches the writer style (`host.docker.internal`); locally a second stable forwarder port round-robins over readers (falls back to the writer when none remain). Discover it via tag `stackwrangler:reader-endpoint-port` on the cluster or `docker port localemu-rds-<cluster>-ro-endpoint` ([#845](https://github.com/kgz/stackwrangler/issues/845)). Cluster `Port` remains the writer/cluster endpoint.
- `ManageMasterUserPassword` stores `{"username","password"}` in Secrets Manager (`rds!…`). The container uses that password
- SQL via `psql` or `mysql`
- **Endpoint hostname** ([#846](https://github.com/kgz/stackwrangler/issues/846)): `DescribeDBInstances` / `DescribeDBClusters` return `Endpoint.Address` / cluster `Endpoint` = `host.docker.internal` (same name Lambda / awsvpc ECS already map via `--add-host host.docker.internal:host-gateway`). Dial `Address:Endpoint.Port` from workloads. MySQL / Aurora MySQL leaves include that name (plus `localhost` / `127.0.0.1`) so `VERIFY_IDENTITY` works. Host CLI caveat: Docker Desktop / some WSL setups resolve `host.docker.internal` to a non-loopback address that does **not** reach published ports — use `127.0.0.1` with `Endpoint.Port`, or add the line from `.awsbox/rds.hosts` (`127.0.0.1 host.docker.internal`) to `/etc/hosts`. Compat: `RDS_PUBLIC_ENDPOINT_HOST=localhost` (or `aws-style`). Prove: `./smokes/data/rds-endpoint-resolvable-smoke.sh`.
- **MySQL TLS with name verify** ([#765](https://github.com/kgz/stackwrangler/issues/765)): instances present a leaf with SANs for the endpoint hostname plus `localhost` / `127.0.0.1`, signed by `.awsbox/tls/rds-ca.pem` (alongside the gateway CA under `.awsbox/tls/`). Point the app RDS-bundle path at that file (PHP `ATTR_SSL_CA`, mysql `--ssl-ca`, etc.). Extra container-dial names (`localemu-rds-<id>`, `<id>`, `<cluster>-writer`) are [#835](https://github.com/kgz/stackwrangler/issues/835).
- DB / cluster parameter groups: user-set parameters go into the Docker CMD (`--loose-name=value` MySQL, `-c name=value` Postgres). Skips `rds.*` names and `{…}` formula values. MySQL `reboot-db-instance` re-applies via `SET GLOBAL`; Postgres recreates the container so `-c` flags refresh ([#703](https://github.com/kgz/stackwrangler/issues/703))

Aurora MySQL binlog setup lives in `localemu-patches/init/start.d/20-rds-mysql.py` (mounted with the other init scripts). `SERVICES` already includes `rds` and `secretsmanager`.

## Engine versions (pinned images)

`localemu-patches/rds_engine_mapping.py` maps every supported `Engine` / `EngineVersion` to an **exact** Docker tag. Unknown versions raise `InvalidParameterCombination` (`Cannot find version …`) — they never silently fall back to floating tags like `mysql:8.0`.

| Engine | Example `EngineVersion` | Docker image |
|--------|-------------------------|--------------|
| `mysql` | `8.0.37` | `mysql:8.0.37` |
| `mysql` | `8.0` (series) | `mysql:8.0.39` |
| `postgres` | `16.3` | `postgres:16.3` |
| `postgres` | `16` (series) | `postgres:16.6` |
| `mariadb` | `11.4.4` | `mariadb:11.4.4` |
| `aurora-mysql` | `8.0.mysql_aurora.3.05.2` or `3.05.2` | `mysql:8.0.32` |
| `aurora-mysql` | `8.0.mysql_aurora.3.07.1` | `mysql:8.0.36` |
| `aurora-mysql` | `8.0.mysql_aurora.3.08.0` | `mysql:8.0.39` |
| `aurora-postgresql` | `16.4` | `postgres:16.4` |

Aurora MySQL 3.x pins follow AWS community compatibility (3.05 → 8.0.32, 3.06 → 8.0.34, 3.07 → 8.0.36, 3.08 → 8.0.39). Defaults are pinned too (`mysql` → `mysql:8.0.39`, `postgres` → `postgres:16.6`).

Keep the map current: `./bin/check-rds-engine-map.sh` compares it to `testdata/rds/describe-db-engine-versions.json`. Smoke: `./smokes/data/rds-engine-version-smoke.sh`.

## Limits

| Area | Behaviour |
|------|-----------|
| Without `RDS_DOCKER_BACKEND` | Moto-only fake hostname — no SQL |
| Cluster writer | `CreateDBCluster` starts the writer. The first extra instance is a reader |
| Reader port | Each reader instance keeps its own host port (`describe-db-instances`). Cluster `ReaderEndpoint` also has a **second** stable forwarder port (tag `stackwrangler:reader-endpoint-port` / container `localemu-rds-<cluster>-ro-endpoint`) that round-robins readers and falls back to the writer ([#845](https://github.com/kgz/stackwrangler/issues/845)). AWS exposes one `Port` for both DNS names; locally the host cannot split `localhost` by name alone |
| Host port pin | `--port` / `stackwrangler:host-port` = published host port; engine listen port stays the image default |
| Aurora MySQL failover | `FailoverDBCluster` promotes via `STOP REPLICA` + clears `super_read_only` and stops the old writer. Like AWS, the cluster `Endpoint` / `Port` do **not** change: a forwarder container `localemu-rds-<cluster>-endpoint` takes over the old writer's host port and sends each new connection to the current writer, so apps that keep the endpoint in config reconnect and keep writing. `ReaderEndpoint` + `Port` reach the writer (as in AWS when no readers are left); with readers remaining it should reach them instead ([#845](https://github.com/kgz/stackwrangler/issues/845)). Under `PERSISTENCE=1`, failover writer + endpoint port survive LocalEmu recreate without resuming the demoted writer ([#839](https://github.com/kgz/stackwrangler/issues/839)). Smoke: `./smokes/data/rds-aurora-mysql-failover-smoke.sh` · `./smokes/data/rds-aurora-mysql-failover-persist-smoke.sh` · [#225](https://github.com/kgz/awsl/issues/225) · [#827](https://github.com/kgz/stackwrangler/issues/827) · [#839](https://github.com/kgz/stackwrangler/issues/839) |
| Aurora MySQL multi-reader | Remaining readers `CHANGE REPLICATION SOURCE` onto the new writer so sibling `SELECT` sees post-failover writes (`./smokes/data/rds-aurora-mysql-multi-reader-failover-smoke.sh` · [#820](https://github.com/kgz/stackwrangler/issues/820)) |
| Managed secret rotation | Create/get only |
| Security groups / VPC | Enforced on the VPC address when a DB subnet group is set ([docs/sg-enforcement.md](sg-enforcement.md)); published host port is separate |
| Private DNS from workloads | [#206](https://github.com/kgz/awsl/issues/206) |
| Console create | Wired for Postgres/MySQL `CreateDBInstance` (`/rds/create`). Aurora engine choice disabled — use `./smokes/data/rds-mysql-smoke.sh` |
| Parameter groups | Console list/detail/edit/create at `/rds/parameter-groups` ([#733](https://github.com/kgz/stackwrangler/issues/733)). `DescribeDBParameters` / cluster variant return `Source=user` for modified params so Terraform converges ([#710](https://github.com/kgz/stackwrangler/issues/710)). User overrides apply to the container CMD at create; MySQL `reboot-db-instance` re-applies via `SET GLOBAL`; Postgres recreates the container so `-c` flags refresh ([#703](https://github.com/kgz/stackwrangler/issues/703)). Engine-default catalogs may be sparse in LocalEmu; default groups stay read-only. |
| Terraform create waiter | Create returns ``available``; Describe stays lock-free / ≤seconds ([#718](https://github.com/kgz/stackwrangler/issues/718)) |

## Aurora scope

Aurora **MySQL** is exercised by `./smokes/data/rds-mysql-smoke.sh` (`create-db-cluster` + reader instance + managed secret), `./smokes/data/rds-aurora-mysql-failover-smoke.sh` (`FailoverDBCluster` + stable endpoint), `./smokes/data/rds-aurora-mysql-failover-persist-smoke.sh` (failover across LocalEmu recreate), and `./smokes/data/rds-aurora-mysql-multi-reader-failover-smoke.sh` (sibling repoint after failover). Console **Create database** does not create Aurora clusters — the Aurora engine tile is disabled with `title="To implement"`. Aurora PostgreSQL remains a follow-up.

Interactions: [rds-create-sql](../docs-site/guide/interactions/rds-create-sql.md) · shot `docs/assets/console/rds-databases.png`.
