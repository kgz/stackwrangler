"""Aurora MySQL writer/reader containers and RDS-managed master secrets.

LocalEmu already maps ``mysql`` / ``aurora-mysql`` onto MySQL images, but
cluster members skip binlog replication and ``ManageMasterUserPassword``
stores a fixed ``admin`` / ``P@55w0rd!`` secret that the container never
uses. This startup patch:

* boots a cluster writer with binary logging and a replication user
* boots readers that clone the app database and stay ``super_read_only``
* ``FailoverDBCluster`` promotes via ``STOP REPLICA`` (not ``pg_ctl``);
  the cluster endpoint host port stays put and a small forwarder container
  takes it over, sending connections to the new writer (#827)
* sibling readers ``CHANGE REPLICATION SOURCE`` onto the new writer
  (upstream ``repoint_reader_to_writer`` is Postgres restart-only) (#820)
* persists post-failover writer + endpoint port under ``PERSISTENCE=1`` so
  LocalEmu restart does not resume the demoted writer (#839)
* cluster ``ReaderEndpoint`` uses a second stable forwarder port that
  round-robins over reader members (falls back to the writer) (#845)
* writes the real username and password into the ``rds!`` secret
* overwrites cluster endpoint host/port (moto pre-fills the AWS hostname)
"""

from __future__ import annotations

import contextvars
import json
import logging
import os
import shlex
import time
import uuid
import zlib

LOG = logging.getLogger("localemu.awsbox.rds_mysql")

_CTX: contextvars.ContextVar[dict[str, object] | None] = contextvars.ContextVar(
    "awsbox_rds_mysql_ctx",
    default=None,
)


def _is_mysql(engine: str) -> bool:
    e = (engine or "").lower()
    return e == "mysql" or e == "mariadb" or e.startswith("aurora-mysql")


def _safe_password(length: int = 24) -> str:
    """Alphanumeric so the MySQL image entrypoint can quote it."""
    import secrets
    import string

    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(length))


def _truthy(value: object) -> bool:
    if value is True or value == 1:
        return True
    if isinstance(value, str) and value.lower() in ("true", "1"):
        return True
    return False


def _request_flag(request, name: str) -> object:
    if name in request:
        return request.get(name)
    for key, val in request.items():
        if isinstance(key, str) and key.lower() == name.lower():
            return val
    return None


def _default_gateway() -> str:
    try:
        with open("/proc/net/route", encoding="utf-8") as fh:
            for line in fh.readlines()[1:]:
                fields = line.split()
                if len(fields) < 3 or fields[1] != "00000000":
                    continue
                raw = fields[2]
                return ".".join(str(int(raw[i : i + 2], 16)) for i in (6, 4, 2, 0))
    except Exception:
        return ""
    return ""


def _ctx_engine() -> str:
    ctx = _CTX.get()
    if not ctx:
        return ""
    engine = ctx.get("engine")
    return engine if isinstance(engine, str) else ""


def _server_id(instance_id: str) -> int:
    return 2 + (zlib.crc32(instance_id.encode()) % 1_000_000)


def _mysql_exec(container: str, sql: str) -> tuple[bytes, bytes]:
    from localemu.utils.docker_utils import DOCKER_CLIENT

    script = (
        'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; '
        "mysql --protocol=tcp -h 127.0.0.1 -uroot -N -e "
        + shlex.quote(sql)
    )
    return DOCKER_CLIENT.exec_in_container(container, ["bash", "-c", script])


def _mysql_writer_init(container: str, repl_user: str, repl_password: str) -> None:
    sql = (
        f"CREATE USER IF NOT EXISTS '{repl_user}'@'%' "
        f"IDENTIFIED WITH mysql_native_password BY '{repl_password}'; "
        f"ALTER USER '{repl_user}'@'%' "
        f"IDENTIFIED WITH mysql_native_password BY '{repl_password}'; "
        "GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* "
        f"TO '{repl_user}'@'%'; FLUSH PRIVILEGES;"
    )
    deadline = time.time() + 90
    last = ""
    while time.time() < deadline:
        try:
            _mysql_exec(container, sql)
            LOG.info("mysql writer %s replication user ready", container)
            return
        except Exception as exc:
            last = str(exc)
            time.sleep(2)
    LOG.warning("mysql writer %s replication user not created: %s", container, last)


def _wait_mysql_reader(container: str, timeout: int) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            out, _err = _mysql_exec(container, "SELECT @@global.super_read_only")
            if out.decode(errors="replace").strip() == "1":
                return True
        except Exception:
            pass
        time.sleep(2)
    return False


def _reader_shell(
    writer_alias: str,
    port: int,
    repl_user: str,
    repl_password: str,
    server_id: int,
) -> str:
    w = shlex.quote(writer_alias)
    user = shlex.quote(repl_user)
    pw = shlex.quote(repl_password)
    sql_pw = repl_password.replace("'", "''")
    sql_user = repl_user.replace("'", "''")
    # Shell text, not a Python format string: keep backslash-n as two chars.
    nl = "\\n"
    return f"""set -eu
root() {{ MYSQL_PWD="$MYSQL_ROOT_PASSWORD" "$@"; }}
echo '[awsbox] mysql reader waiting for writer {writer_alias}'
deadline=$(( $(date +%s) + 180 ))
until root mysqladmin --protocol=tcp -h {w} -P {int(port)} -uroot ping --silent; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo '[awsbox] writer never accepted connections' >&2
    exit 1
  fi
  sleep 2
done
until MYSQL_PWD={pw} mysql --protocol=tcp -h {w} -P {int(port)} -u {user} -e 'SELECT 1' >/dev/null 2>&1; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo '[awsbox] replication user never authenticated' >&2
    exit 1
  fi
  sleep 2
done
echo '[awsbox] mysql reader starting local server'
docker-entrypoint.sh mysqld \
  --server-id={int(server_id)} \
  --log-bin=binlog \
  --binlog-format=ROW \
  --relay-log=relay-bin \
  --bind-address=0.0.0.0 \
  --default-authentication-plugin=mysql_native_password &
pid=$!
deadline=$(( $(date +%s) + 180 ))
until root mysqladmin --protocol=tcp -h 127.0.0.1 -uroot ping --silent; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo '[awsbox] local mysqld did not come up' >&2
    exit 1
  fi
  sleep 2
done
db="${{MYSQL_DATABASE:-main}}"
echo "[awsbox] cloning $db from writer"
root mysqldump --protocol=tcp -h {w} -P {int(port)} -uroot \
  --single-transaction --source-data=2 --set-gtid-purged=OFF \
  --databases "$db" > /tmp/awsbox-mysql.dump
line=$(grep -E 'CHANGE (REPLICATION SOURCE|MASTER) TO' /tmp/awsbox-mysql.dump | head -1 || true)
file=$(printf '%s{nl}' "$line" | sed -n "s/.*\\(SOURCE_LOG_FILE\\|MASTER_LOG_FILE\\)='\\([^']*\\)'.*/\\2/p")
pos=$(printf '%s{nl}' "$line" | sed -n "s/.*\\(SOURCE_LOG_POS\\|MASTER_LOG_POS\\)=\\([0-9][0-9]*\\).*/\\2/p")
if [ -z "$file" ] || [ -z "$pos" ]; then
  echo '[awsbox] dump has no binlog position' >&2
  printf '%s{nl}' "$line" >&2
  exit 1
fi
echo "[awsbox] replica source $file:$pos"
root mysql --protocol=tcp -h 127.0.0.1 -uroot < /tmp/awsbox-mysql.dump
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e "STOP REPLICA; RESET REPLICA ALL;" || true
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e "CHANGE REPLICATION SOURCE TO SOURCE_HOST='{writer_alias}', SOURCE_PORT={int(port)}, SOURCE_USER='{sql_user}', SOURCE_PASSWORD='{sql_pw}', SOURCE_LOG_FILE='$file', SOURCE_LOG_POS=$pos, GET_SOURCE_PUBLIC_KEY=1; START REPLICA;"
ready=0
st=''
for _ in $(seq 1 60); do
  st=$(root mysql --protocol=tcp -h 127.0.0.1 -uroot -e 'SHOW REPLICA STATUS\\G' || true)
  if printf '%s{nl}' "$st" | grep -Eq 'Replica_IO_Running: Yes|Slave_IO_Running: Yes' \
    && printf '%s{nl}' "$st" | grep -Eq 'Replica_SQL_Running: Yes|Slave_SQL_Running: Yes'; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" != 1 ]; then
  echo '[awsbox] replica did not start' >&2
  printf '%s{nl}' "$st" >&2
  exit 1
fi
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e 'SET GLOBAL read_only=ON; SET GLOBAL super_read_only=ON;'
echo '[awsbox] mysql reader is super_read_only'
wait "$pid"
"""


def _find_topology_for_instance(instance_id: str):
    """Resolve cluster topology for a member container (labels first)."""
    try:
        from localemu.services.rds.cluster_orchestrator import get_orchestrator
        from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops
        from localemu.services.rds.docker.db_manager import CLUSTER_ID_LABEL
        from localemu.utils.docker_utils import DOCKER_CLIENT

        orch = get_orchestrator(make_docker_cluster_ops())
        inspect = DOCKER_CLIENT.inspect_container(f"localemu-rds-{instance_id}")
        labels = (inspect.get("Config") or {}).get("Labels") or {}
        cid = labels.get(CLUSTER_ID_LABEL)
        if isinstance(cid, str) and cid:
            return orch.topology(cid)
    except Exception:
        LOG.debug("topology lookup failed for %s", instance_id, exc_info=True)
    return None


def _container_is_mysql(instance_id: str) -> bool:
    topo = _find_topology_for_instance(instance_id)
    if topo is not None and _is_mysql(topo.engine):
        return True
    try:
        from localemu.utils.docker_utils import DOCKER_CLIENT

        inspect = DOCKER_CLIENT.inspect_container(f"localemu-rds-{instance_id}")
        env = (inspect.get("Config") or {}).get("Env") or []
        return any(isinstance(e, str) and e.startswith("MYSQL_") for e in env)
    except Exception:
        return False


def _mysql_promote_to_writer(instance_id: str) -> None:
    """STOP REPLICA + clear super_read_only; install replication user."""
    from localemu.services.rds.docker.cluster_init import (
        REPLICATION_USER,
        replication_password_for_cluster,
    )

    container = f"localemu-rds-{instance_id}"
    deadline = time.time() + 60
    last = ""
    while time.time() < deadline:
        try:
            _mysql_exec(container, "STOP REPLICA")
            _mysql_exec(container, "RESET REPLICA ALL")
            _mysql_exec(
                container,
                "SET GLOBAL read_only=OFF; SET GLOBAL super_read_only=OFF;",
            )
            break
        except Exception as exc:
            last = str(exc)
            time.sleep(2)
    else:
        raise RuntimeError(f"mysql promote failed on {instance_id}: {last}")

    topo = _find_topology_for_instance(instance_id)
    if topo is not None:
        repl_pw = replication_password_for_cluster(
            topo.cluster_id, topo.master_password,
        )
        _mysql_writer_init(container, REPLICATION_USER, repl_pw)
    LOG.info("mysql promoted %s to writable source", instance_id)


def _mysql_writer_dial_host(cluster_id: str, host_port: int) -> str | None:
    """Cluster-network address of the member published on ``host_port``.

    During failover the orchestrator calls ``set_writer_network_alias``
    before sibling repoint, but the *old* writer still holds the
    ``<cluster>-writer`` alias until it is stopped afterward. Dialing
    the alias can therefore dump/repoint against the demoted source.
    The host publish port uniquely identifies the newly promoted writer.
    """
    from localemu.services.rds.docker.db_manager import cluster_network_name
    from localemu.utils.docker_utils import DOCKER_CLIENT

    net = cluster_network_name(cluster_id)
    try:
        containers = DOCKER_CLIENT.list_containers() or []
    except Exception:
        containers = []
    for entry in containers:
        name = ""
        if isinstance(entry, dict):
            names = entry.get("Names") or entry.get("names") or []
            if isinstance(names, list) and names:
                name = str(names[0]).lstrip("/")
            else:
                raw = entry.get("name") or entry.get("Name") or ""
                name = str(raw).lstrip("/")
        elif isinstance(entry, str):
            name = entry.lstrip("/")
        if not name.startswith("localemu-rds-"):
            continue
        try:
            inspect = DOCKER_CLIENT.inspect_container(name)
        except Exception:
            continue
        ports = (inspect.get("NetworkSettings") or {}).get("Ports") or {}
        matched = False
        for key, bindings in ports.items():
            if not str(key).startswith("3306/") or not bindings:
                continue
            for binding in bindings:
                if not isinstance(binding, dict):
                    continue
                hp = binding.get("HostPort")
                if str(hp) == str(host_port):
                    matched = True
                    break
            if matched:
                break
        if not matched:
            continue
        networks = (inspect.get("NetworkSettings") or {}).get("Networks") or {}
        net_info = networks.get(net) if isinstance(networks, dict) else None
        if not isinstance(net_info, dict):
            continue
        ip = net_info.get("IPAddress")
        if isinstance(ip, str) and ip:
            return ip
        # Fall back to the instance id DNS name on the cluster network.
        return name.removeprefix("localemu-rds-")
    return None


def _mysql_repoint_reader_to_writer(
    reader_instance_id: str, writer_alias: str, port: int,
) -> None:
    """Re-base a MySQL sibling onto the new writer after FailoverDBCluster.

    Upstream ``DockerClusterOps.repoint_reader_to_writer`` only
    ``docker stop/start``s the standby so a Postgres CMD re-runs
    ``pg_basebackup``. MySQL readers keep ``/var/lib/mysql`` on a
    named volume, so a bare restart leaves ``SOURCE_HOST`` on the old
    (stopped) writer. Re-dump the app schema from the new writer and
    ``CHANGE REPLICATION SOURCE`` instead.

    Dial the new writer by cluster-network IP resolved from ``port``
    (host publish), not ``writer_alias`` — the demoted writer still
    holds that alias until the orchestrator stops it after repoint.
    """
    from localemu.services.rds.docker.cluster_init import (
        REPLICATION_USER,
        replication_password_for_cluster,
    )
    from localemu.utils.docker_utils import DOCKER_CLIENT

    container = f"localemu-rds-{reader_instance_id}"
    topo = _find_topology_for_instance(reader_instance_id)
    if topo is None:
        LOG.warning(
            "mysql repoint %s: no topology; skipping", reader_instance_id,
        )
        return

    source_host = _mysql_writer_dial_host(topo.cluster_id, int(port))
    if not source_host:
        LOG.warning(
            "mysql repoint %s: no member on host port %s; falling back to %s",
            reader_instance_id, port, writer_alias,
        )
        source_host = writer_alias

    repl_pw = replication_password_for_cluster(
        topo.cluster_id, topo.master_password,
    )
    sql_pw = repl_pw.replace("'", "''")
    sql_user = REPLICATION_USER.replace("'", "''")
    w = shlex.quote(source_host)
    host_sql = source_host.replace("'", "''")
    # Shell text, not a Python format string: keep backslash-n as two chars.
    nl = "\\n"
    script = f"""set -eu
root() {{ MYSQL_PWD="$MYSQL_ROOT_PASSWORD" "$@"; }}
echo '[awsbox] mysql repoint {reader_instance_id} -> {source_host} (alias={writer_alias} host_port={int(port)})'
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e "STOP REPLICA; RESET REPLICA ALL;" || true
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e "SET GLOBAL super_read_only=OFF; SET GLOBAL read_only=OFF;"
db=$(root mysql --protocol=tcp -h 127.0.0.1 -uroot -N -e "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN ('mysql','information_schema','performance_schema','sys') LIMIT 1" || true)
[ -n "$db" ] || db=main
deadline=$(( $(date +%s) + 90 ))
until root mysqladmin --protocol=tcp -h {w} -P 3306 -uroot ping --silent; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo '[awsbox] new writer never accepted connections' >&2
    exit 1
  fi
  sleep 2
done
echo "[awsbox] cloning $db from new writer"
root mysqldump --protocol=tcp -h {w} -P 3306 -uroot \
  --single-transaction --source-data=2 --set-gtid-purged=OFF \
  --databases "$db" > /tmp/awsbox-mysql-repoint.dump
line=$(grep -E 'CHANGE (REPLICATION SOURCE|MASTER) TO' /tmp/awsbox-mysql-repoint.dump | head -1 || true)
file=$(printf '%s{nl}' "$line" | sed -n "s/.*\\(SOURCE_LOG_FILE\\|MASTER_LOG_FILE\\)='\\([^']*\\)'.*/\\2/p")
pos=$(printf '%s{nl}' "$line" | sed -n "s/.*\\(SOURCE_LOG_POS\\|MASTER_LOG_POS\\)=\\([0-9][0-9]*\\).*/\\2/p")
if [ -z "$file" ] || [ -z "$pos" ]; then
  echo '[awsbox] repoint dump has no binlog position' >&2
  printf '%s{nl}' "$line" >&2
  exit 1
fi
echo "[awsbox] replica source $file:$pos"
root mysql --protocol=tcp -h 127.0.0.1 -uroot < /tmp/awsbox-mysql-repoint.dump
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e "CHANGE REPLICATION SOURCE TO SOURCE_HOST='{host_sql}', SOURCE_PORT=3306, SOURCE_USER='{sql_user}', SOURCE_PASSWORD='{sql_pw}', SOURCE_LOG_FILE='$file', SOURCE_LOG_POS=$pos, GET_SOURCE_PUBLIC_KEY=1; START REPLICA;"
ready=0
st=''
for _ in $(seq 1 60); do
  st=$(root mysql --protocol=tcp -h 127.0.0.1 -uroot -e 'SHOW REPLICA STATUS\\G' || true)
  if printf '%s{nl}' "$st" | grep -Eq 'Replica_IO_Running: Yes|Slave_IO_Running: Yes' \
    && printf '%s{nl}' "$st" | grep -Eq 'Replica_SQL_Running: Yes|Slave_SQL_Running: Yes'; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" != 1 ]; then
  echo '[awsbox] repointed replica did not start' >&2
  printf '%s{nl}' "$st" >&2
  exit 1
fi
root mysql --protocol=tcp -h 127.0.0.1 -uroot -e 'SET GLOBAL read_only=ON; SET GLOBAL super_read_only=ON;'
echo '[awsbox] mysql reader repointed'
"""
    try:
        DOCKER_CLIENT.exec_in_container(container, ["bash", "-c", script])
        LOG.info(
            "mysql repointed %s → %s:3306", reader_instance_id, source_host,
        )
    except Exception:
        LOG.warning(
            "mysql repoint failed for %s → %s",
            reader_instance_id, source_host, exc_info=True,
        )
        raise


def _sync_moto_mysql_writer(context, cluster_id: str, new_writer_id: str) -> None:
    """Flip IsClusterWriter on moto clustered instances after Docker failover."""
    try:
        import moto.backends as moto_backends

        backend = moto_backends.get_backend("rds")[context.account_id][context.region]
        cluster = backend.clusters.get(cluster_id)
        if cluster is None:
            return
        for member in list(cluster._members):
            member.is_cluster_writer = (
                member.db_instance_identifier == new_writer_id
            )
    except Exception:
        LOG.debug(
            "moto mysql cluster %s: failed to sync writer %s",
            cluster_id, new_writer_id, exc_info=True,
        )


def _describe_cluster_dict(context, cluster_id: str) -> dict:
    """Build a DBCluster dict for FailoverDBCluster without re-entering moto
    via a forged Describe context (account/protocol mismatch → 404)."""
    import moto.backends as moto_backends

    out: dict = {"DBClusterIdentifier": cluster_id, "Status": "available"}
    try:
        backend = moto_backends.get_backend("rds")[context.account_id][context.region]
        cluster_obj = backend.clusters.get(cluster_id)
    except Exception:
        cluster_obj = None
    if cluster_obj is not None:
        out["Engine"] = getattr(cluster_obj, "engine", None) or "aurora-mysql"
        out["EngineVersion"] = getattr(cluster_obj, "engine_version", None)
        out["MasterUsername"] = getattr(cluster_obj, "master_username", None)
        secret = getattr(cluster_obj, "master_user_secret", None)
        if isinstance(secret, dict):
            out["MasterUserSecret"] = secret
        members = []
        for member in list(cluster_obj._members):
            members.append({
                "DBInstanceIdentifier": member.db_instance_identifier,
                "IsClusterWriter": bool(member.is_cluster_writer),
                "DBClusterParameterGroupStatus": "in-sync",
                "PromotionTier": getattr(member, "promotion_tier", 1),
            })
        out["DBClusterMembers"] = members
    _stamp_cluster(context, out)
    return out


def _writer_host_port_from_docker(cid: str) -> int | None:
    """Host publish port for a cluster writer after PERSISTENCE reload.

    Reconcile only walks moto ``databases`` (reader instances), so the writer
    keyed by cluster id is often missing from DockerDbManager after LocalEmu
    recreate even when ``localemu-rds-<cid>`` is still running.
    """
    try:
        from localemu.utils.docker_utils import DOCKER_CLIENT

        inspect = DOCKER_CLIENT.inspect_container(f"localemu-rds-{cid}")
    except Exception:
        return None
    ports = (inspect.get("NetworkSettings") or {}).get("Ports") or {}
    for key, bindings in ports.items():
        if not key.startswith("3306/") or not bindings:
            continue
        host = bindings[0].get("HostPort") if isinstance(bindings[0], dict) else None
        if isinstance(host, str) and host.isdigit():
            return int(host)
    return None


def _writer_host_port_from_meta(cid: str) -> int | None:
    try:
        from localemu import config

        data = getattr(getattr(config, "dirs", None), "data", None)
        if not data:
            return None
        path = f"{data}/rds-host-port/{cid}.json"
        with open(path, encoding="utf-8") as fh:
            meta = json.load(fh)
    except Exception:
        return None
    port = meta.get("host_port") if isinstance(meta, dict) else None
    if isinstance(port, int):
        return port
    if isinstance(port, str) and port.isdigit():
        return int(port)
    return None


def _stamp_cluster(context, cluster: dict) -> None:
    from localemu.services.rds.provider import _init_db_manager, _rds_endpoint_address

    cid = cluster.get("DBClusterIdentifier")
    if not cid:
        return
    host_port = 0
    # Orchestrator endpoint map tracks the live writer after FailoverDBCluster.
    try:
        from localemu.services.rds.cluster_orchestrator import get_orchestrator
        from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops

        orch = get_orchestrator(make_docker_cluster_ops())
        host_port = int(orch.writer_port(cid) or 0)
    except Exception:
        host_port = 0
    if not host_port:
        mgr = _init_db_manager()
        info = mgr.get_instance_info(cid) if mgr else None
        host_port = getattr(info, "host_port", None) if info is not None else None
    if not host_port:
        host_port = _writer_host_port_from_docker(cid) or _writer_host_port_from_meta(cid)
    if not host_port:
        return
    region = context.region or "us-east-1"
    cluster["Endpoint"] = _rds_endpoint_address(cid, region)
    cluster["Port"] = int(host_port)
    cluster["ReaderEndpoint"] = _rds_endpoint_address(f"{cid}-ro", region)
    cluster["Status"] = "available"
    # Keep the reader forwarder in sync whenever Describe/create stamps.
    try:
        ro_port = _ensure_reader_endpoint(cid)
    except Exception:
        LOG.debug("reader endpoint ensure skipped for %s", cid, exc_info=True)
        ro_port = None
    if not ro_port:
        ro_port = _published_ro_port(cid) or _load_ro_port(cid)
    if ro_port:
        # AWS has no ReaderPort field; local clients discover the second
        # forwarder port via this tag (or docker port on the ro-endpoint).
        tags = cluster.get("TagList")
        if not isinstance(tags, list):
            tags = []
        tags = [
            t for t in tags
            if not (isinstance(t, dict) and t.get("Key") == _READER_PORT_TAG)
        ]
        tags.append({"Key": _READER_PORT_TAG, "Value": str(int(ro_port))})
        cluster["TagList"] = tags


# Tiny TCP forwarder with round-robin across Docker-network aliases.
# Targets are re-read from argv at start; recreate the container when the
# reader set changes. Empty reader set → forward to ``<cluster>-writer``.
_READER_PROXY_PY = """
import asyncio, sys
Ts = sys.argv[1:]
i = 0
async def pipe(r, w):
    try:
        while True:
            d = await r.read(65536)
            if not d:
                break
            w.write(d)
            await w.drain()
    except Exception:
        pass
    finally:
        w.close()
async def handle(cr, cw):
    global i
    n = len(Ts)
    start = i % n
    i = start + 1
    for k in range(n):
        t = Ts[(start + k) % n]
        try:
            ur, uw = await asyncio.open_connection(t, 3306)
        except OSError:
            continue
        await asyncio.gather(pipe(cr, uw), pipe(ur, cw))
        return
    cw.close()
async def main():
    srv = await asyncio.start_server(handle, "0.0.0.0", 3306)
    await srv.serve_forever()
asyncio.run(main())
"""
_ENDPOINT_IMAGE = "localemu/ec2-base:v4"
_READER_PORT_TAG = "stackwrangler:reader-endpoint-port"


def _reader_endpoint_container(cluster_id: str) -> str:
    return f"localemu-rds-{cluster_id}-ro-endpoint"


def _reader_targets(cluster_id: str) -> list[str]:
    """Docker-network aliases for the reader forwarder (writer fallback)."""
    try:
        from localemu.services.rds.cluster_orchestrator import get_orchestrator
        from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops

        orch = get_orchestrator(make_docker_cluster_ops())
        topo = orch.topology(cluster_id)
        if topo is not None:
            readers = [m.instance_id for m in topo.readers if m.instance_id]
            if readers:
                return readers
    except Exception:
        LOG.debug("reader targets lookup failed for %s", cluster_id, exc_info=True)
    return [f"{cluster_id}-writer"]


def _ro_meta_path(cluster_id: str):
    try:
        from localemu import config

        data = getattr(getattr(config, "dirs", None), "data", None)
        if not data:
            return None
        from pathlib import Path

        root = Path(str(data)) / "rds-host-port"
        root.mkdir(parents=True, exist_ok=True)
        return root / f"{cluster_id}-ro-endpoint.json"
    except Exception:
        return None


def _load_ro_port(cluster_id: str) -> int | None:
    path = _ro_meta_path(cluster_id)
    if path is None or not path.is_file():
        return None
    try:
        meta = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    port = meta.get("host_port") if isinstance(meta, dict) else None
    if isinstance(port, int) and port > 0:
        return port
    if isinstance(port, str) and port.isdigit():
        return int(port)
    return None


def _save_ro_port(cluster_id: str, port: int) -> None:
    path = _ro_meta_path(cluster_id)
    if path is None:
        return
    try:
        path.write_text(json.dumps({"host_port": int(port)}), encoding="utf-8")
    except Exception:
        LOG.debug("reader endpoint meta write failed for %s", cluster_id, exc_info=True)


def _delete_ro_meta(cluster_id: str) -> None:
    path = _ro_meta_path(cluster_id)
    if path is None:
        return
    try:
        path.unlink(missing_ok=True)
    except Exception:
        LOG.debug("reader endpoint meta delete failed for %s", cluster_id, exc_info=True)


def _published_ro_port(cluster_id: str) -> int | None:
    """Host port currently published by the reader forwarder container."""
    try:
        from localemu.utils.docker_utils import DOCKER_CLIENT

        inspect = DOCKER_CLIENT.inspect_container(_reader_endpoint_container(cluster_id))
    except Exception:
        return None
    ports = (inspect.get("NetworkSettings") or {}).get("Ports") or {}
    for key, bindings in ports.items():
        if not key.startswith("3306/") or not bindings:
            continue
        host = bindings[0].get("HostPort") if isinstance(bindings[0], dict) else None
        if isinstance(host, str) and host.isdigit():
            return int(host)
    return None


def _running_reader_targets(cluster_id: str) -> list[str] | None:
    try:
        from localemu.utils.docker_utils import DOCKER_CLIENT

        inspect = DOCKER_CLIENT.inspect_container(_reader_endpoint_container(cluster_id))
    except Exception:
        return None
    labels = (inspect.get("Config") or {}).get("Labels") or {}
    raw = labels.get("localemu.rds-reader-targets")
    if not isinstance(raw, str):
        return None
    return [p for p in raw.split(",") if p]


def _allocate_ro_port(cluster_id: str) -> int:
    existing = _load_ro_port(cluster_id) or _published_ro_port(cluster_id)
    if existing:
        return int(existing)
    from localemu.utils.net import get_free_tcp_port

    port = int(get_free_tcp_port())
    _save_ro_port(cluster_id, port)
    return port


def _ensure_reader_endpoint(cluster_id: str) -> int | None:
    """Hold a stable reader-endpoint host port; RR across readers (#845)."""
    from localemu.services.rds.docker.db_manager import cluster_network_name
    from localemu.utils.container_utils.container_client import PortMappings
    from localemu.utils.docker_utils import DOCKER_CLIENT

    targets = _reader_targets(cluster_id)
    host_port = _allocate_ro_port(cluster_id)
    name = _reader_endpoint_container(cluster_id)
    want = ",".join(targets)
    try:
        if DOCKER_CLIENT.is_container_running(name):
            have = _running_reader_targets(cluster_id)
            pub = _published_ro_port(cluster_id)
            if have == targets and pub == host_port:
                return host_port
    except Exception:
        pass

    ports = PortMappings()
    ports.add(int(host_port), 3306)
    last = ""
    for _ in range(10):
        try:
            DOCKER_CLIENT.remove_container(name, force=True, check_existence=True)
            DOCKER_CLIENT.run_container(
                _ENDPOINT_IMAGE,
                name=name,
                entrypoint="python3",
                command=["-c", _READER_PROXY_PY, *targets],
                ports=ports,
                network=cluster_network_name(cluster_id),
                detach=True,
                labels={
                    "localemu.rds-reader-endpoint": cluster_id,
                    "localemu.rds-reader-targets": want,
                },
            )
            _save_ro_port(cluster_id, host_port)
            LOG.info(
                "cluster %s reader endpoint port %s → %s",
                cluster_id, host_port, want,
            )
            return host_port
        except Exception as exc:
            last = str(exc)
            time.sleep(1)
    LOG.warning(
        "cluster %s reader endpoint forwarder on %s failed: %s",
        cluster_id, host_port, last,
    )
    return None


def _cleanup_reader_endpoint(cluster_id: str) -> None:
    from localemu.utils.docker_utils import DOCKER_CLIENT

    try:
        DOCKER_CLIENT.remove_container(
            _reader_endpoint_container(cluster_id), force=True, check_existence=True,
        )
    except Exception:
        LOG.warning(
            "cluster %s reader endpoint cleanup failed", cluster_id, exc_info=True,
        )
    _delete_ro_meta(cluster_id)


# Tiny TCP forwarder: resolves the target per connection, so it follows the
# ``<cluster>-writer`` network alias across later failovers too.
_ENDPOINT_PROXY_PY = """
import asyncio, sys
T = sys.argv[1]
async def pipe(r, w):
    try:
        while True:
            d = await r.read(65536)
            if not d:
                break
            w.write(d)
            await w.drain()
    except Exception:
        pass
    finally:
        w.close()
async def handle(cr, cw):
    try:
        ur, uw = await asyncio.open_connection(T, 3306)
    except OSError:
        cw.close()
        return
    await asyncio.gather(pipe(cr, uw), pipe(ur, cw))
async def main():
    srv = await asyncio.start_server(handle, "0.0.0.0", 3306)
    await srv.serve_forever()
asyncio.run(main())
"""
# ponytail: reuse the warm EC2 base image (has python3, built by ``up``) instead
# of pulling a proxy image; swap for a slim image if it ever matters.
_ENDPOINT_IMAGE = "localemu/ec2-base:v4"


def _endpoint_container(cluster_id: str) -> str:
    return f"localemu-rds-{cluster_id}-endpoint"


def _failover_meta_path(cluster_id: str):
    """PERSISTENCE path for post-failover writer + endpoint port (#839)."""
    try:
        from localemu import config

        if not getattr(config, "PERSISTENCE", False):
            return None
        data = getattr(getattr(config, "dirs", None), "data", None)
        if not data:
            return None
        from pathlib import Path

        root = Path(str(data)) / "rds-host-port"
        root.mkdir(parents=True, exist_ok=True)
        safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in cluster_id)
        return root / f"{safe}-failover.json"
    except Exception:
        return None


def _write_failover_meta(
    cluster_id: str,
    *,
    current_writer_id: str,
    endpoint_port: int,
    old_writer_id: str | None = None,
) -> None:
    path = _failover_meta_path(cluster_id)
    if path is None:
        return
    payload = {
        "cluster_id": cluster_id,
        "current_writer_id": current_writer_id,
        "endpoint_port": int(endpoint_port),
        "old_writer_id": old_writer_id or cluster_id,
        "endpoint_forwarder": True,
    }
    try:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload), encoding="utf-8")
        os.replace(tmp, path)
        LOG.info(
            "aurora failover meta saved %s writer=%s endpoint_port=%s",
            cluster_id, current_writer_id, endpoint_port,
        )
    except Exception:
        LOG.debug("failover meta write failed for %s", cluster_id, exc_info=True)


def _read_failover_meta(cluster_id: str) -> dict | None:
    path = _failover_meta_path(cluster_id)
    if path is None or not path.is_file():
        # PERSISTENCE may be off during early import; still try data dir
        # when called from 21-rds-host-port restore (config already live).
        try:
            from localemu import config
            from pathlib import Path

            data = getattr(getattr(config, "dirs", None), "data", None)
            if not data:
                return None
            safe = "".join(
                ch if ch.isalnum() or ch in "-_" else "_" for ch in cluster_id
            )
            path = Path(str(data)) / "rds-host-port" / f"{safe}-failover.json"
            if not path.is_file():
                return None
        except Exception:
            return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        LOG.debug("failover meta read failed for %s", cluster_id, exc_info=True)
        return None
    return raw if isinstance(raw, dict) else None


def _delete_failover_meta(cluster_id: str) -> None:
    path = _failover_meta_path(cluster_id)
    if path is None:
        try:
            from localemu import config
            from pathlib import Path

            data = getattr(getattr(config, "dirs", None), "data", None)
            if not data:
                return
            safe = "".join(
                ch if ch.isalnum() or ch in "-_" else "_" for ch in cluster_id
            )
            path = Path(str(data)) / "rds-host-port" / f"{safe}-failover.json"
        except Exception:
            return
    try:
        path.unlink(missing_ok=True)
    except Exception:
        LOG.debug("failover meta delete failed for %s", cluster_id, exc_info=True)


def _published_endpoint_port(cluster_id: str) -> int | None:
    try:
        from localemu.utils.docker_utils import DOCKER_CLIENT

        inspect = DOCKER_CLIENT.inspect_container(_endpoint_container(cluster_id))
    except Exception:
        return None
    ports = (inspect.get("NetworkSettings") or {}).get("Ports") or {}
    for key, bindings in ports.items():
        if not key.startswith("3306/") or not bindings:
            continue
        host = bindings[0].get("HostPort") if isinstance(bindings[0], dict) else None
        if isinstance(host, str) and host.isdigit():
            return int(host)
    return None


def _start_cluster_endpoint(cluster_id: str, host_port: int) -> bool:
    """Hold the cluster endpoint port and forward it to the current writer."""
    from localemu.services.rds.docker.db_manager import cluster_network_name
    from localemu.utils.container_utils.container_client import PortMappings
    from localemu.utils.docker_utils import DOCKER_CLIENT

    name = _endpoint_container(cluster_id)
    want = int(host_port)
    try:
        if DOCKER_CLIENT.is_container_running(name):
            pub = _published_endpoint_port(cluster_id)
            if pub == want:
                return True
    except Exception:
        pass
    ports = PortMappings()
    ports.add(want, 3306)
    last = ""
    # The old writer was just stopped; give Docker a moment to free the port.
    for _ in range(10):
        try:
            DOCKER_CLIENT.remove_container(name, force=True, check_existence=True)
            DOCKER_CLIENT.run_container(
                _ENDPOINT_IMAGE,
                name=name,
                entrypoint="python3",
                command=["-c", _ENDPOINT_PROXY_PY, f"{cluster_id}-writer"],
                ports=ports,
                network=cluster_network_name(cluster_id),
                detach=True,
                labels={"localemu.rds-cluster-endpoint": cluster_id},
            )
            LOG.info("cluster %s endpoint port %s now forwards to the writer", cluster_id, want)
            return True
        except Exception as exc:
            last = str(exc)
            time.sleep(1)
    LOG.warning("cluster %s endpoint forwarder on %s failed: %s", cluster_id, want, last)
    return False


def _moto_writer_id(cluster) -> str | None:
    members = getattr(cluster, "_members", None) or []
    for member in list(members):
        if bool(getattr(member, "is_cluster_writer", False)):
            mid = getattr(member, "db_instance_identifier", None)
            if isinstance(mid, str) and mid:
                return mid
    return None


def _restore_failover_cluster(mgr, cluster_id: str, cluster, region: str, meta: dict) -> bool:
    """After PERSISTENCE load: keep demoted writer stopped, rebuild orch + forwarder.

    Called from 21-rds-host-port ``_restore_cluster_writers`` when failover
    meta says the original ``localemu-rds-<cid>`` is no longer the writer.
    """
    from localemu.services.rds.cluster_orchestrator import get_orchestrator
    from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops
    from localemu.services.rds.docker.db_manager import (
        cluster_network_name,
        ensure_cluster_network,
    )
    from localemu.utils.docker_utils import DOCKER_CLIENT

    current_writer = meta.get("current_writer_id")
    if not isinstance(current_writer, str) or not current_writer:
        current_writer = _moto_writer_id(cluster)
    if not isinstance(current_writer, str) or not current_writer:
        LOG.warning("aurora failover restore %s: no current writer id", cluster_id)
        return False

    endpoint_port = meta.get("endpoint_port")
    if isinstance(endpoint_port, str) and endpoint_port.isdigit():
        endpoint_port = int(endpoint_port)
    if not isinstance(endpoint_port, int) or endpoint_port <= 0:
        LOG.warning("aurora failover restore %s: bad endpoint_port", cluster_id)
        return False

    # Never resume the demoted original writer — it would steal the
    # forwarder port and become a second writable source (#839).
    old_name = f"localemu-rds-{cluster_id}"
    try:
        inspect = DOCKER_CLIENT.inspect_container(old_name)
        if bool((inspect.get("State") or {}).get("Running")):
            LOG.info(
                "aurora failover restore %s: stopping demoted writer container",
                cluster_id,
            )
            DOCKER_CLIENT.stop_container(old_name, timeout=10)
    except Exception:
        pass

    # Drop stale mgr entry keyed by cluster id (was the old writer).
    with mgr._lock:
        mgr._instances.pop(cluster_id, None)

    writer_host_port = 0
    try:
        w_inspect = DOCKER_CLIENT.inspect_container(f"localemu-rds-{current_writer}")
        ports = (w_inspect.get("NetworkSettings") or {}).get("Ports") or {}
        for key, bindings in ports.items():
            if not key.startswith("3306/") or not bindings:
                continue
            host = bindings[0].get("HostPort") if isinstance(bindings[0], dict) else None
            if isinstance(host, str) and host.isdigit():
                writer_host_port = int(host)
                break
    except Exception:
        writer_host_port = 0
    if not writer_host_port:
        held = mgr.get_instance_info(current_writer)
        writer_host_port = int(getattr(held, "host_port", 0) or 0) if held else 0

    master_user = getattr(cluster, "master_username", None) or "admin"
    master_pass = ""
    # Creds live on the original writer meta or the live writer instance.
    for cid_key in (cluster_id, current_writer):
        try:
            from pathlib import Path
            from localemu import config

            data = getattr(getattr(config, "dirs", None), "data", None)
            if not data:
                continue
            safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in cid_key)
            path = Path(str(data)) / "rds-host-port" / f"{safe}.json"
            if not path.is_file():
                continue
            host_meta = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(host_meta, dict):
                pw = host_meta.get("master_password")
                if isinstance(pw, str) and pw:
                    master_pass = pw
                user = host_meta.get("master_username")
                if isinstance(user, str) and user:
                    master_user = user
                if master_pass:
                    break
        except Exception:
            continue
    if not master_pass:
        held = mgr.get_instance_info(current_writer) or mgr.get_instance_info(cluster_id)
        if held is not None:
            master_pass = getattr(held, "master_password", "") or ""
            user = getattr(held, "master_username", None)
            if isinstance(user, str) and user:
                master_user = user
    if not master_pass:
        LOG.warning(
            "aurora failover restore %s: no master password for orch register",
            cluster_id,
        )
        return False

    engine = getattr(cluster, "engine", None) or "aurora-mysql"
    try:
        ensure_cluster_network(cluster_id)
        orch = get_orchestrator(make_docker_cluster_ops())
        orch.register_cluster(
            cluster_id=cluster_id,
            engine=engine,
            network_name=cluster_network_name(cluster_id),
            master_username=master_user,
            master_password=master_pass,
        )
        # Rebuild membership from moto; promoted instance is the writer.
        # Skip the demoted original writer container (still a moto member,
        # stopped) so orch does not treat it as a live reader.
        members = getattr(cluster, "_members", None) or []
        for member in list(members):
            mid = getattr(member, "db_instance_identifier", None)
            if not isinstance(mid, str) or not mid:
                continue
            if mid == cluster_id and mid != current_writer:
                continue
            is_writer = mid == current_writer
            host_port = writer_host_port if is_writer else 0
            if not host_port:
                info = mgr.get_instance_info(mid)
                host_port = int(getattr(info, "host_port", 0) or 0) if info else 0
            orch.register_member(
                cluster_id,
                mid,
                is_writer=is_writer,
                promotion_tier=int(getattr(member, "promotion_tier", 1) or 1),
                host_port=host_port,
            )
        if current_writer != cluster_id:
            try:
                ops = make_docker_cluster_ops()
                ops.set_writer_network_alias(cluster_id, current_writer)
            except Exception:
                LOG.debug(
                    "failover restore %s: writer alias rebind failed",
                    cluster_id, exc_info=True,
                )
        if _start_cluster_endpoint(cluster_id, endpoint_port):
            orch._endpoints.set_writer_port(cluster_id, endpoint_port)
        else:
            LOG.warning(
                "aurora failover restore %s: forwarder on %s failed",
                cluster_id, endpoint_port,
            )
            return False
        # Stamp moto cluster Port so Describe matches the forwarder.
        try:
            if hasattr(cluster, "port"):
                cluster.port = endpoint_port
        except Exception:
            pass
        LOG.info(
            "aurora failover restore %s: writer=%s endpoint_port=%s (%s)",
            cluster_id, current_writer, endpoint_port, region,
        )
        return True
    except Exception:
        LOG.warning(
            "aurora failover restore %s failed", cluster_id, exc_info=True,
        )
        return False


# Tiny TCP forwarder: resolves the target per connection, so it follows the
# ``<cluster>-writer`` network alias across later failovers too.
_ENDPOINT_PROXY_PY = """
import asyncio, sys
T = sys.argv[1]
async def pipe(r, w):
    try:
        while True:
            d = await r.read(65536)
            if not d:
                break
            w.write(d)
            await w.drain()
    except Exception:
        pass
    finally:
        w.close()
async def handle(cr, cw):
    try:
        ur, uw = await asyncio.open_connection(T, 3306)
    except OSError:
        cw.close()
        return
    await asyncio.gather(pipe(cr, uw), pipe(ur, cw))
async def main():
    srv = await asyncio.start_server(handle, "0.0.0.0", 3306)
    await srv.serve_forever()
asyncio.run(main())
"""
# ponytail: reuse the warm EC2 base image (has python3, built by ``up``) instead
# of pulling a proxy image; swap for a slim image if it ever matters.
_ENDPOINT_IMAGE = "localemu/ec2-base:v4"


def _endpoint_container(cluster_id: str) -> str:
    return f"localemu-rds-{cluster_id}-endpoint"


def _start_cluster_endpoint(cluster_id: str, host_port: int) -> bool:
    """Hold the cluster endpoint port and forward it to the current writer."""
    from localemu.services.rds.docker.db_manager import cluster_network_name
    from localemu.utils.container_utils.container_client import PortMappings
    from localemu.utils.docker_utils import DOCKER_CLIENT

    name = _endpoint_container(cluster_id)
    try:
        if DOCKER_CLIENT.is_container_running(name):
            return True
    except Exception:
        pass
    ports = PortMappings()
    ports.add(int(host_port), 3306)
    last = ""
    # The old writer was just stopped; give Docker a moment to free the port.
    for _ in range(10):
        try:
            DOCKER_CLIENT.remove_container(name, force=True, check_existence=True)
            DOCKER_CLIENT.run_container(
                _ENDPOINT_IMAGE,
                name=name,
                entrypoint="python3",
                command=["-c", _ENDPOINT_PROXY_PY, f"{cluster_id}-writer"],
                ports=ports,
                network=cluster_network_name(cluster_id),
                detach=True,
                labels={"localemu.rds-cluster-endpoint": cluster_id},
            )
            LOG.info("cluster %s endpoint port %s now forwards to the writer", cluster_id, host_port)
            return True
        except Exception as exc:
            last = str(exc)
            time.sleep(1)
    LOG.warning("cluster %s endpoint forwarder on %s failed: %s", cluster_id, host_port, last)
    return False


def _publish_managed_secret(context, resource: dict, username: str, password: str) -> None:
    from moto.secretsmanager import secretsmanager_backends

    secret_view = resource.get("MasterUserSecret")
    if not isinstance(secret_view, dict):
        LOG.warning("managed secret missing on RDS response")
        return
    arn = secret_view.get("SecretArn")
    if not isinstance(arn, str) or not arn:
        LOG.warning("managed secret arn missing")
        return
    account = context.account_id
    region = context.region or "us-east-1"
    backend = secretsmanager_backends[account][region]
    secret = None
    for key, val in backend.secrets.items():
        if key == arn or getattr(val, "arn", None) == arn:
            secret = val
            break
    if secret is None:
        LOG.warning(
            "managed secret %s not found (account=%s region=%s keys=%s)",
            arn, account, region, list(backend.secrets)[:6],
        )
        return
    payload = json.dumps({"username": username, "password": password})
    secret.secret_string = payload
    vid = secret.default_version_id
    if vid and vid in secret.versions:
        secret.versions[vid]["secret_string"] = payload
    else:
        for version in secret.versions.values():
            if "AWSCURRENT" in (version.get("version_stages") or []):
                version["secret_string"] = payload
                break
    secret_view["SecretStatus"] = "active"
    LOG.info("rds managed secret updated %s", arn)


def _require_mapped_engine(request) -> None:
    """Reject unknown EngineVersion before Moto/Docker (AWS InvalidParameterCombination)."""
    from localemu.aws.api import CommonServiceException
    from localemu.services.rds.docker.engine_mapping import (
        UnknownEngineVersionError,
        resolve_engine_image,
    )

    engine = _request_flag(request, "Engine")
    version = _request_flag(request, "EngineVersion")
    if not isinstance(engine, str) or not engine:
        return
    # Cluster members often omit EngineVersion; Docker inherits from the cluster.
    if version is None or version == "":
        return
    if not isinstance(version, str):
        return
    try:
        resolve_engine_image(engine, version)
    except UnknownEngineVersionError as exc:
        raise CommonServiceException(
            "InvalidParameterCombination",
            str(exc),
            status_code=400,
        ) from exc


def _install() -> None:
    from localemu.services.rds.docker import cluster_init
    from localemu.services.rds.docker.cluster_init import DockerClusterOps
    from localemu.services.rds.docker.db_manager import DockerDbManager
    from localemu.services.rds import provider

    if getattr(cluster_init.is_postgres_engine, "_awsbox_mysql", False):
        return

    orig_is_pg = cluster_init.is_postgres_engine
    orig_writer = cluster_init.writer_postgres_command
    orig_reader = cluster_init.reader_container_command
    orig_apply = cluster_init.apply_writer_init
    orig_wait = cluster_init._wait_for_postgres_in_container
    orig_do = DockerDbManager._do_create_db_instance
    orig_wait_port = DockerDbManager._wait_for_port
    orig_create_cluster = provider._handle_create_db_cluster
    orig_create_instance = provider._handle_create_db_instance
    orig_failover = provider._handle_failover_db_cluster
    orig_delete_cluster = provider._handle_delete_db_cluster
    orig_promote = DockerClusterOps.promote_to_writer
    orig_repoint = DockerClusterOps.repoint_reader_to_writer
    orig_dispatcher = provider.RdsDispatcher

    def is_postgres_engine(engine: str) -> bool:
        if _is_mysql(engine):
            return True
        return orig_is_pg(engine)

    def writer_postgres_command(max_readers: int = 16) -> list[str]:
        if _is_mysql(_ctx_engine()):
            return [
                "mysqld",
                "--server-id=1",
                "--log-bin=binlog",
                "--binlog-format=ROW",
                "--bind-address=0.0.0.0",
                "--default-authentication-plugin=mysql_native_password",
            ]
        return orig_writer(max_readers)

    def reader_container_command(
        writer_alias: str,
        port: int,
        repl_user: str,
        repl_password: str,
        max_readers: int = 16,
    ) -> list[str]:
        if _is_mysql(_ctx_engine()):
            ctx = _CTX.get() or {}
            instance_id = ctx.get("instance_id")
            sid = _server_id(instance_id if isinstance(instance_id, str) else "reader")
            return [
                "bash",
                "-c",
                _reader_shell(writer_alias, port, repl_user, repl_password, sid),
            ]
        return orig_reader(writer_alias, port, repl_user, repl_password, max_readers)

    def apply_writer_init(container_name, master_username, repl_user, repl_password):
        if _is_mysql(_ctx_engine()):
            _mysql_writer_init(container_name, repl_user, repl_password)
            return None
        return orig_apply(container_name, master_username, repl_user, repl_password)

    def _wait_for_postgres_in_container(container_name, master_username, timeout=60):
        if _is_mysql(_ctx_engine()):
            return _wait_mysql_reader(container_name, timeout)
        return orig_wait(container_name, master_username, timeout)

    def _wait_for_port(self, port, host="127.0.0.1", timeout=30):
        import socket as _socket

        # Published host ports are reachable via the container default
        # gateway, not via 127.0.0.1 inside LocalEmu.
        hosts = [host]
        gw = _default_gateway()
        if gw and gw not in hosts:
            hosts.append(gw)
        deadline = time.monotonic() + max(int(timeout), 90)
        while time.monotonic() < deadline:
            for candidate in hosts:
                try:
                    with _socket.create_connection((candidate, int(port)), timeout=1):
                        return True
                except OSError:
                    pass
            time.sleep(0.5)
        LOG.warning("Port %s did not become ready (tried %s)", port, hosts)
        return orig_wait_port(self, port, host, timeout=1)

    def _do_create(self, db_instance_id, engine, *args, **kwargs):
        token = _CTX.set(
            {
                "engine": (engine or "").lower(),
                "instance_id": db_instance_id,
                "is_writer": bool(kwargs.get("is_writer")),
            }
        )
        try:
            return orig_do(self, db_instance_id, engine, *args, **kwargs)
        finally:
            _CTX.reset(token)

    def _arm_managed_password(request) -> bool:
        managed = _truthy(_request_flag(request, "ManageMasterUserPassword"))
        if managed and not request.get("MasterUserPassword"):
            request["MasterUserPassword"] = _safe_password()
        if managed:
            LOG.info(
                "ManageMasterUserPassword=%r",
                _request_flag(request, "ManageMasterUserPassword"),
            )
        return managed

    def _handle_create_db_cluster(context, request):
        _require_mapped_engine(request)
        managed = _arm_managed_password(request)
        result = orig_create_cluster(context, request)
        cluster = (result or {}).get("DBCluster")
        if isinstance(cluster, dict):
            _stamp_cluster(context, cluster)
            if managed and request.get("MasterUserPassword"):
                username = cluster.get("MasterUsername") or request.get("MasterUsername") or "admin"
                _publish_managed_secret(
                    context,
                    cluster,
                    username if isinstance(username, str) else "admin",
                    request["MasterUserPassword"],
                )
        return result

    def _handle_create_db_instance(context, request):
        _require_mapped_engine(request)
        managed = _arm_managed_password(request)
        result = orig_create_instance(context, request)
        inst = (result or {}).get("DBInstance")
        if managed and isinstance(inst, dict) and request.get("MasterUserPassword"):
            username = inst.get("MasterUsername") or request.get("MasterUsername") or "admin"
            _publish_managed_secret(
                context,
                inst,
                username if isinstance(username, str) else "admin",
                request["MasterUserPassword"],
            )
        # Refresh reader forwarder targets when a cluster member is added.
        cluster_id = _request_flag(request, "DBClusterIdentifier")
        if isinstance(cluster_id, str) and cluster_id:
            try:
                _ensure_reader_endpoint(cluster_id)
            except Exception:
                LOG.debug(
                    "reader endpoint refresh after create instance skipped",
                    exc_info=True,
                )
        return result

    def _handle_describe_db_clusters(context, request):
        from localemu.services.moto import call_moto

        result = call_moto(context)
        for cluster in result.get("DBClusters") or []:
            if isinstance(cluster, dict):
                _stamp_cluster(context, cluster)
        return result

    def promote_to_writer(self, instance_id: str) -> None:
        if _container_is_mysql(instance_id):
            _mysql_promote_to_writer(instance_id)
            return
        return orig_promote(self, instance_id)

    def repoint_reader_to_writer(
        self, reader_instance_id: str, writer_alias: str, port: int,
    ) -> None:
        if _container_is_mysql(reader_instance_id):
            _mysql_repoint_reader_to_writer(
                reader_instance_id, writer_alias, port,
            )
            return
        return orig_repoint(self, reader_instance_id, writer_alias, port)

    def _handle_failover_db_cluster(context, request):
        """MySQL path: promote via STOP REPLICA (not pg_ctl); skip moto's
        two-instance check when the LocalEmu writer is only a Docker member.
        """
        from localemu.aws.api import CommonServiceException
        from localemu.services.rds.cluster_orchestrator import (
            NoFailoverTargetError,
            get_orchestrator,
        )
        from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops

        cluster_id = request.get("DBClusterIdentifier")
        target = request.get("TargetDBInstanceIdentifier") or None
        orch = get_orchestrator(make_docker_cluster_ops())
        topo = orch.topology(cluster_id) if cluster_id else None
        if topo is None or not _is_mysql(topo.engine):
            return orig_failover(context, request)
        endpoint_port = orch.writer_port(cluster_id)

        try:
            new_writer = orch.failover(cluster_id, target_instance_id=target)
        except NoFailoverTargetError as exc:
            raise CommonServiceException(
                "InvalidDBClusterStateFault", str(exc), status_code=400,
            ) from exc
        except KeyError as exc:
            raise CommonServiceException(
                "DBClusterNotFoundFault",
                f"Cluster not found: {cluster_id}",
                status_code=404,
            ) from exc

        if endpoint_port and endpoint_port != new_writer.host_port:
            # AWS keeps the cluster endpoint across failover: keep its port.
            if _start_cluster_endpoint(cluster_id, endpoint_port):
                orch._endpoints.set_writer_port(cluster_id, endpoint_port)
                _write_failover_meta(
                    cluster_id,
                    current_writer_id=new_writer.instance_id,
                    endpoint_port=int(endpoint_port),
                    old_writer_id=cluster_id,
                )
        _sync_moto_mysql_writer(context, cluster_id, new_writer.instance_id)
        try:
            _ensure_reader_endpoint(cluster_id)
        except Exception:
            LOG.debug(
                "reader endpoint refresh after failover skipped",
                exc_info=True,
            )
        cluster = _describe_cluster_dict(context, cluster_id)
        LOG.info(
            "FailoverDBCluster mysql %s: new writer is %s (port=%s)",
            cluster_id, new_writer.instance_id, new_writer.host_port,
        )
        return {"DBCluster": cluster}

    def _handle_delete_db_cluster(context, request):
        from localemu.utils.docker_utils import DOCKER_CLIENT

        cluster_id = request.get("DBClusterIdentifier")
        result = orig_delete_cluster(context, request)
        if not cluster_id:
            return result
        if isinstance(cluster_id, str):
            _cleanup_reader_endpoint(cluster_id)
        _delete_failover_meta(cluster_id)
        # Moto already dropped the cluster: log cleanup errors, never fail the call.
        try:
            DOCKER_CLIENT.remove_container(
                _endpoint_container(cluster_id), force=True, check_existence=True,
            )
        except Exception:
            LOG.warning("cluster %s endpoint forwarder cleanup failed", cluster_id, exc_info=True)
        # After failover the stopped original writer is no longer a member,
        # so upstream delete skips its container.
        writer = f"localemu-rds-{cluster_id}"
        try:
            DOCKER_CLIENT.inspect_container(writer)
        except Exception:
            return result
        try:
            mgr = provider._init_db_manager()
            if mgr is not None:
                mgr.delete_db_instance(cluster_id)
            DOCKER_CLIENT.remove_container(writer, force=True, check_existence=True)
        except Exception:
            LOG.warning("old writer %s cleanup failed", cluster_id, exc_info=True)
        return result

    def RdsDispatcher(service_model):
        table = orig_dispatcher(service_model)
        table["CreateDBCluster"] = _handle_create_db_cluster
        table["CreateDBInstance"] = _handle_create_db_instance
        table["DescribeDBClusters"] = _handle_describe_db_clusters
        table["FailoverDBCluster"] = _handle_failover_db_cluster
        table["DeleteDBCluster"] = _handle_delete_db_cluster
        return table

    def _rebind_live_dispatch() -> None:
        # PERSISTENCE loads RDS before start.d and freezes the Skeleton table
        # with upstream handlers — same issue as 21-rds-host-port Create*.
        try:
            from localemu.services.plugins import SERVICE_PLUGINS

            svc = SERVICE_PLUGINS.get_service("rds")
            skeleton = getattr(svc, "skeleton", None) if svc is not None else None
            table = getattr(skeleton, "dispatch_table", None)
            if not isinstance(table, dict):
                return
            for op, handler in (
                ("CreateDBCluster", _handle_create_db_cluster),
                ("CreateDBInstance", _handle_create_db_instance),
                ("DescribeDBClusters", _handle_describe_db_clusters),
                ("FailoverDBCluster", _handle_failover_db_cluster),
                ("DeleteDBCluster", _handle_delete_db_cluster),
            ):
                if op in table:
                    table[op] = handler
            LOG.info("rds mysql rebound live Create*/Describe/Failover/DeleteCluster dispatch")
        except Exception:
            LOG.debug("rds mysql dispatch rebind skipped", exc_info=True)

    # Writer stop/resume + hard volume-recreate lives in 21-rds-host-port
    # (_restore_cluster_writers) so host-port meta + ContextVar pins apply.
    # Expose failover restore for that path (#839).
    provider._awsbox_read_failover_meta = _read_failover_meta
    provider._awsbox_write_failover_meta = _write_failover_meta
    provider._awsbox_restore_failover_cluster = _restore_failover_cluster

    setattr(is_postgres_engine, "_awsbox_mysql", True)
    cluster_init.is_postgres_engine = is_postgres_engine
    cluster_init.writer_postgres_command = writer_postgres_command
    cluster_init.reader_container_command = reader_container_command
    cluster_init.apply_writer_init = apply_writer_init
    cluster_init._wait_for_postgres_in_container = _wait_for_postgres_in_container
    DockerClusterOps.promote_to_writer = promote_to_writer
    DockerClusterOps.repoint_reader_to_writer = repoint_reader_to_writer
    DockerDbManager._do_create_db_instance = _do_create
    DockerDbManager._wait_for_port = _wait_for_port
    provider._handle_create_db_cluster = _handle_create_db_cluster
    provider._handle_create_db_instance = _handle_create_db_instance
    provider._handle_failover_db_cluster = _handle_failover_db_cluster
    provider._handle_delete_db_cluster = _handle_delete_db_cluster
    provider._INTERCEPTED_OPS["CreateDBCluster"] = _handle_create_db_cluster
    provider._INTERCEPTED_OPS["CreateDBInstance"] = _handle_create_db_instance
    provider._INTERCEPTED_OPS["DescribeDBClusters"] = _handle_describe_db_clusters
    provider._INTERCEPTED_OPS["FailoverDBCluster"] = _handle_failover_db_cluster
    provider._INTERCEPTED_OPS["DeleteDBCluster"] = _handle_delete_db_cluster
    provider.RdsDispatcher = RdsDispatcher
    _rebind_live_dispatch()
    LOG.info("awsbox rds mysql patch applied")


_install()
