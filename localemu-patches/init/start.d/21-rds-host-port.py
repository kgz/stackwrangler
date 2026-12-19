"""Stable, selectable RDS published host ports (#705).

LocalEmu's Docker RDS backend always called ``get_free_tcp_port()``, so
``Endpoint.Port`` changed after reboot / LocalEmu restart / persistence
recreate. This patch:

* treats CreateDBInstance / CreateDBCluster ``Port`` as the **published
  host** port (container listen port stays the engine default)
* accepts tag ``stackwrangler:host-port`` (or ``awsbox:host-port``) when
  ``Port`` is omitted
* errors clearly when the requested host port is taken
* reuses the first-assigned host port on persistence recreate via the
  moto-stored port
"""

from __future__ import annotations

import contextvars
import json
import logging
import os
import threading
from pathlib import Path

LOG = logging.getLogger("localemu.awsbox.rds_host_port")

_RDS_META_DIRNAME = "rds-host-port"

# Create may run on a worker thread; ContextVar alone does not cross that
# boundary. Pending pins are keyed by DB instance id (set in the API handler,
# consumed in _do_create on the worker).
_PENDING_HOST_PORTS: dict[str, int] = {}
_PENDING_LOCK = threading.Lock()

_PREFERRED_HOST_PORT: contextvars.ContextVar[int | None] = contextvars.ContextVar(
    "awsbox_rds_preferred_host_port",
    default=None,
)

# Set when allocate fails; Create* handlers swallow Exception into
# create-failed, so we surface a clear InvalidParameterValue after.
_PORT_ALLOC_ERROR: contextvars.ContextVar[int | None] = contextvars.ContextVar(
    "awsbox_rds_host_port_alloc_error",
    default=None,
)

# port_can_be_bound runs in LocalEmu's netns, so host-only listeners (IDE
# port-forwarders, other stacks) only surface as a Docker start failure on the
# worker thread. Keyed by DB instance id; guarded by _PENDING_LOCK (#1014).
_BIND_CONFLICTS: dict[str, int] = {}

_HOST_PORT_TAG_KEYS = ("stackwrangler:host-port", "awsbox:host-port")


class HostPortInUse(Exception):
    """Requested published host port cannot be bound."""

    def __init__(self, port: int):
        self.port = int(port)
        super().__init__(
            f"Host port {self.port} is already in use; "
            "choose a free port or omit --port / stackwrangler:host-port"
        )


def _request_get(request, name: str):
    if name in request:
        return request.get(name)
    for key, val in request.items():
        if isinstance(key, str) and key.lower() == name.lower():
            return val
    return None


def _parse_port(value: object) -> int | None:
    if value is None or value is False:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value > 0 else None
    if isinstance(value, str):
        text = value.strip()
        if not text or text.lower() in ("none", "null"):
            return None
        try:
            port = int(text)
        except ValueError:
            return None
        return port if port > 0 else None
    return None


def _iter_tag_pairs(request) -> list[tuple[str, str]]:
    raw = _request_get(request, "Tags")
    if raw is None:
        raw = _request_get(request, "TagList")
    if raw is None:
        return []
    if isinstance(raw, dict):
        # Query protocol sometimes nests members under a single dict.
        members = raw.get("Tag") or raw.get("member") or raw.get("Tags")
        if members is None:
            pairs: list[tuple[str, str]] = []
            key = raw.get("Key") or raw.get("key")
            val = raw.get("Value") or raw.get("value")
            if isinstance(key, str) and val is not None:
                pairs.append((key, str(val)))
            return pairs
        raw = members
    if not isinstance(raw, (list, tuple)):
        return []
    out: list[tuple[str, str]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        key = item.get("Key") or item.get("key")
        val = item.get("Value") or item.get("value")
        if isinstance(key, str) and val is not None:
            out.append((key, str(val)))
    return out


def _tag_host_port(request) -> int | None:
    tags = {k.lower(): v for k, v in _iter_tag_pairs(request)}
    for key in _HOST_PORT_TAG_KEYS:
        if key in tags:
            return _parse_port(tags[key])
    return None


def _resolve_preferred_host_port(request) -> int | None:
    port = _parse_port(_request_get(request, "Port"))
    if port is not None:
        return port
    return _tag_host_port(request)


def _norm_id(db_id: object) -> str | None:
    # Moto lowercases DB instance / cluster ids; upstream passes the lowered id
    # to the Docker manager while handlers still see the request's casing.
    if not isinstance(db_id, str) or not db_id:
        return None
    return db_id.lower()


def _set_pending_host_port(db_id: object, port: int | None) -> None:
    key = _norm_id(db_id)
    if key is None:
        return
    with _PENDING_LOCK:
        if port is None:
            _PENDING_HOST_PORTS.pop(key, None)
        else:
            _PENDING_HOST_PORTS[key] = int(port)


def _take_pending_host_port(db_id: str) -> int | None:
    key = _norm_id(db_id)
    if key is None:
        return None
    with _PENDING_LOCK:
        return _PENDING_HOST_PORTS.pop(key, None)


def _bind_conflict_text(exc: BaseException) -> str | None:
    # start_container raises a bare ContainerException() from the APIError, so
    # the daemon text lives on __cause__ and str(exc) is empty.
    cur: BaseException | None = exc
    for _ in range(5):
        if cur is None:
            break
        text = f"{getattr(cur, 'message', '') or ''} {cur}"
        low = text.lower()
        if "address already in use" in low or "port is already allocated" in low:
            return text.strip()
        cur = cur.__cause__ or cur.__context__
    return None


def _record_bind_conflict(db_id: str, port: int) -> None:
    key = _norm_id(db_id)
    if key is None:
        return
    with _PENDING_LOCK:
        _BIND_CONFLICTS[key] = int(port)


def _take_bind_conflict(db_id: object) -> int | None:
    key = _norm_id(db_id)
    if key is None:
        return None
    with _PENDING_LOCK:
        return _BIND_CONFLICTS.pop(key, None)


def _moto_rds_backend(context):
    import moto.backends as moto_backends

    return moto_backends.get_backend("rds")[context.account_id][context.region or "us-east-1"]


def _remove_containers(*names: str) -> None:
    from localemu.utils.docker_utils import DOCKER_CLIENT

    for name in names:
        try:
            DOCKER_CLIENT.remove_container(name, force=True, check_existence=True)
        except Exception:
            LOG.warning("rollback: container %s removal failed", name, exc_info=True)


def _remove_tls_leaf(db_id: str) -> None:
    try:
        from localemu.services.rds import provider

        hook = getattr(provider, "_awsbox_remove_rds_tls_leaf", None)
        if callable(hook):
            hook(db_id)
    except Exception:
        LOG.warning("rollback: TLS leaf removal failed for %s", db_id, exc_info=True)


def _rollback_instance(context, db_id: str) -> None:
    """Undo a CreateDBInstance whose container never started (#1014).

    Create already made the data volume, TLS leaf and (PERSISTENCE) host-port
    meta; with the moto record gone a later DeleteDBInstance 404s first, so
    nothing else would ever reclaim them.
    """
    key = _norm_id(db_id)
    if key is None:
        return
    try:
        backend = _moto_rds_backend(context)
        moto_db = backend.databases.get(key)
        if moto_db is not None:
            # Rollback of a create the caller never got, so protection doesn't apply.
            moto_db.deletion_protection = False
            backend.delete_db_instance(key)
    except Exception:
        LOG.warning("rollback: moto instance %s delete failed", key, exc_info=True)
    _remove_containers(f"localemu-rds-{key}")
    _delete_instance_meta(key)
    _remove_instance_data_volume(key)
    _remove_tls_leaf(key)


def _rollback_cluster(context, cluster_id: str) -> None:
    """Undo a CreateDBCluster whose writer never started (#1016).

    Upstream already ran ensure_cluster_network + orch.register_cluster and
    20-rds-mysql stamped the reader-endpoint forwarder before we see the
    conflict, so drop all of it alongside the moto record.
    """
    from localemu.utils.docker_utils import DOCKER_CLIENT

    key = _norm_id(cluster_id)
    if key is None:
        return
    try:
        backend = _moto_rds_backend(context)
        cluster = backend.clusters.get(key)
        if cluster is not None:
            cluster.deletion_protection = False
            backend.delete_db_cluster(key)
    except Exception:
        LOG.warning("rollback: moto cluster %s delete failed", key, exc_info=True)
    try:
        from localemu.services.rds.cluster_orchestrator import get_orchestrator
        from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops

        get_orchestrator(make_docker_cluster_ops()).forget_cluster(key)
    except Exception:
        LOG.warning("rollback: orchestrator forget failed for %s", key, exc_info=True)
    _remove_containers(
        f"localemu-rds-{key}-ro-endpoint",
        f"localemu-rds-{key}-endpoint",
        f"localemu-rds-{key}",
    )
    # 20-rds-mysql writes the reader-endpoint port file even without PERSISTENCE.
    try:
        from localemu import config

        data = getattr(getattr(config, "dirs", None), "data", None)
        if data:
            ro_meta = Path(str(data)) / _RDS_META_DIRNAME / f"{key}-ro-endpoint.json"
            ro_meta.unlink(missing_ok=True)
    except Exception:
        LOG.warning("rollback: reader endpoint meta removal failed for %s", key, exc_info=True)
    _delete_instance_meta(key)
    _remove_instance_data_volume(key)
    _remove_tls_leaf(key)
    try:
        from localemu.services.rds.docker.db_manager import cluster_network_name

        DOCKER_CLIENT.delete_network(cluster_network_name(key))
    except Exception:
        LOG.warning("rollback: cluster network removal failed for %s", key, exc_info=True)


def _host_port_free(port: int, *, exclude_db_id: str | None = None) -> bool:
    from localemu.utils.net import port_can_be_bound

    try:
        from localemu.services.rds.provider import _init_db_manager

        mgr = _init_db_manager()
    except Exception:
        mgr = None
    if mgr is not None:
        for db_id, info in list(getattr(mgr, "_instances", {}).items()):
            if exclude_db_id is not None and db_id == exclude_db_id:
                continue
            if info is None:
                continue
            if getattr(info, "host_port", None) == port:
                return False
    return bool(port_can_be_bound(port))


def _ensure_host_port_free(port: int, *, exclude_db_id: str | None = None) -> None:
    if not _host_port_free(port, exclude_db_id=exclude_db_id):
        _PORT_ALLOC_ERROR.set(port)
        raise HostPortInUse(port)


def _raise_port_in_use(port: int):
    from localemu.aws.api import CommonServiceException as _CSE

    raise _CSE(
        "InvalidParameterValue",
        (
            f"Host port {port} is already in use; "
            "choose a free port or omit --port / stackwrangler:host-port"
        ),
        status_code=400,
    )


def _apply_preferred_to_request(request, preferred: int) -> None:
    # Moto + Docker create both read Port; we remap Port → published host
    # port inside _do_create (container listen stays engine default).
    request["Port"] = preferred


def _raise_if_port_alloc_failed(preferred: int | None):
    err = _PORT_ALLOC_ERROR.get()
    if err is not None:
        _raise_port_in_use(err)
    if preferred is None:
        return


def _meta_dir() -> Path | None:
    try:
        from localemu import config

        if not getattr(config, "PERSISTENCE", False):
            return None
        data = getattr(getattr(config, "dirs", None), "data", None)
        if not data:
            return None
        path = Path(str(data)) / _RDS_META_DIRNAME
        path.mkdir(parents=True, exist_ok=True)
        return path
    except Exception:
        LOG.debug("rds host-port meta dir unavailable", exc_info=True)
        return None


def _meta_path(db_id: str) -> Path | None:
    root = _meta_dir()
    key = _norm_id(db_id)
    if root is None or key is None:
        return None
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in key)
    return root / f"{safe}.json"


def _write_instance_meta(info) -> None:
    path = _meta_path(getattr(info, "db_instance_id", "") or "")
    if path is None:
        LOG.debug("skip rds host-port meta write (persistence off or no data dir)")
        return
    payload = {
        "db_instance_id": info.db_instance_id,
        "host_port": int(info.host_port),
        "master_username": info.master_username,
        "master_password": info.master_password,
        "engine": info.engine,
        "db_name": info.db_name,
        "db_instance_class": info.db_instance_class,
        "vpc_id": info.vpc_id,
        "cluster_id": getattr(info, "cluster_id", None),
        "is_writer": bool(getattr(info, "is_writer", False)),
    }
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload), encoding="utf-8")
    os.replace(tmp, path)
    LOG.info("rds host-port meta saved %s port=%s", info.db_instance_id, info.host_port)


def _read_instance_meta(db_id: str) -> dict[str, object] | None:
    path = _meta_path(db_id)
    if path is None or not path.is_file():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        LOG.debug("failed reading rds host-port meta for %s", db_id, exc_info=True)
        return None
    return raw if isinstance(raw, dict) else None


def _delete_instance_meta(db_id: str) -> None:
    path = _meta_path(db_id)
    if path is None:
        return
    try:
        path.unlink(missing_ok=True)
    except Exception:
        LOG.debug("failed deleting rds host-port meta for %s", db_id, exc_info=True)


def _remove_instance_data_volume(db_id: str) -> None:
    """Drop ``localemu-rds-<id>-data`` after API delete (#844).

    Upstream ``delete_db_instance`` only stops/removes the engine container;
    the named volume was kept for PERSISTENCE recreate after ``docker rm``.
    Real AWS delete without a final snapshot removes storage, and
    ``docs/dev-mode.md`` says delete removes the volume in both modes.
    Never raise — delete API success must not depend on volume cleanup.
    """
    key = _norm_id(db_id)
    if key is None:
        return
    volume_name = f"localemu-rds-{key}-data"
    try:
        import docker as docker_sdk

        client = docker_sdk.from_env()
        try:
            vol = client.volumes.get(volume_name)
        except Exception:
            return
        try:
            vol.remove(force=True)
        except Exception:
            # Container remove can race; one retry after a short wait.
            import time

            time.sleep(0.5)
            try:
                client.volumes.get(volume_name).remove(force=True)
            except Exception:
                LOG.warning(
                    "rds delete: failed removing volume %s",
                    volume_name,
                    exc_info=True,
                )
                return
        LOG.info("rds delete: removed data volume %s", volume_name)
    except Exception:
        LOG.debug(
            "rds delete: volume cleanup skipped for %s",
            volume_name,
            exc_info=True,
        )



def _tcp_mysql_ready(host_port: int, timeout: float = 1.5) -> bool:
    """True when something on the published port speaks the MySQL greeting."""
    import socket

    try:
        with socket.create_connection(("127.0.0.1", int(host_port)), timeout=timeout) as sock:
            sock.settimeout(timeout)
            # MySQL protocol starts with a server greeting; empty/reset → dead.
            greeting = sock.recv(5)
            return bool(greeting)
    except OSError:
        return False


def _heal_failover_promoted_writer(
    mgr, cluster_id: str, cluster, region: str, failover_meta: dict,
) -> None:
    """Upstream persist may ``docker start`` the promoted reader container.

    That re-runs the reader entrypoint (waits for a stopped writer) and kills
    the post-failover mysqld. Rebuild as a writer against the same volume (#839).
    """
    from localemu.services.rds.docker.db_manager import (
        cluster_network_name,
        ensure_cluster_network,
    )
    from localemu.services.rds.cluster_orchestrator import get_orchestrator
    from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops
    from localemu.utils.docker_utils import DOCKER_CLIENT

    current_writer = failover_meta.get("current_writer_id")
    if not isinstance(current_writer, str) or not current_writer:
        return
    if current_writer == cluster_id:
        return

    meta = _read_instance_meta(current_writer) or {}
    preferred = _parse_port(meta.get("host_port"))
    if preferred is None:
        preferred = _parse_port(failover_meta.get("endpoint_port"))
    # Prefer the instance's own published port over the cluster endpoint port.
    try:
        inspect = DOCKER_CLIENT.inspect_container(f"localemu-rds-{current_writer}")
        ports = (inspect.get("NetworkSettings") or {}).get("Ports") or {}
        for key, bindings in ports.items():
            if not key.startswith("3306/") or not bindings:
                continue
            host = bindings[0].get("HostPort") if isinstance(bindings[0], dict) else None
            if isinstance(host, str) and host.isdigit():
                preferred = int(host)
                break
    except Exception:
        pass
    if preferred is None:
        held = mgr.get_instance_info(current_writer)
        preferred = _parse_port(getattr(held, "host_port", None) if held else None)
    if preferred is None:
        LOG.warning(
            "failover heal %s: no host port for promoted writer %s",
            cluster_id, current_writer,
        )
        return

    if _tcp_mysql_ready(preferred):
        LOG.info(
            "failover heal %s: promoted writer %s already accepting on %s",
            cluster_id, current_writer, preferred,
        )
        return

    volume_name = f"localemu-rds-{current_writer}-data"
    try:
        import docker as docker_sdk

        docker_sdk.from_env().volumes.get(volume_name)
    except Exception:
        LOG.warning(
            "failover heal %s: volume %s missing — cannot rebuild writer",
            cluster_id, volume_name,
        )
        return

    master_pass = meta.get("master_password") if isinstance(meta.get("master_password"), str) else ""
    master_user = meta.get("master_username") if isinstance(meta.get("master_username"), str) else ""
    if not master_pass:
        cluster_meta = _read_instance_meta(cluster_id) or {}
        pw = cluster_meta.get("master_password")
        master_pass = pw if isinstance(pw, str) else ""
        user = cluster_meta.get("master_username")
        if isinstance(user, str) and user:
            master_user = user
    if not master_user:
        master_user = getattr(cluster, "master_username", None) or "admin"
    if not master_pass:
        LOG.warning(
            "failover heal %s: no password to recreate promoted writer %s",
            cluster_id, current_writer,
        )
        return

    engine = meta.get("engine") if isinstance(meta.get("engine"), str) else None
    if not engine:
        engine = getattr(cluster, "engine", None) or "aurora-mysql"
    db_name = meta.get("db_name") if isinstance(meta.get("db_name"), str) else None
    if not db_name:
        db_name = getattr(cluster, "database_name", None) or getattr(cluster, "db_name", None)
    db_instance_class = meta.get("db_instance_class")
    if not isinstance(db_instance_class, str) or not db_instance_class:
        db_instance_class = "db.t3.micro"

    name = f"localemu-rds-{current_writer}"
    LOG.info(
        "failover heal %s: rebuilding promoted writer %s as writer on port %s "
        "(reader entrypoint resume left mysqld dead)",
        cluster_id, current_writer, preferred,
    )
    try:
        DOCKER_CLIENT.remove_container(name, force=True, check_existence=True)
    except Exception:
        LOG.debug("failover heal: remove %s failed", name, exc_info=True)

    with mgr._lock:
        mgr._instances.pop(current_writer, None)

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
        _set_pending_host_port(current_writer, preferred)
        pref_token = _PREFERRED_HOST_PORT.set(preferred)
        try:
            _ensure_host_port_free(preferred, exclude_db_id=current_writer)
            info = mgr.create_db_instance(
                db_instance_id=current_writer,
                engine=engine,
                engine_version=getattr(cluster, "engine_version", None),
                master_username=master_user,
                master_password=master_pass,
                db_name=db_name if isinstance(db_name, str) else None,
                allocated_storage=20,
                db_instance_class=db_instance_class,
                port=None,
                cluster_id=cluster_id,
                is_writer=True,
            )
        finally:
            _PREFERRED_HOST_PORT.reset(pref_token)
        orch.register_member(
            cluster_id,
            current_writer,
            is_writer=True,
            promotion_tier=1,
            host_port=info.host_port,
        )
        try:
            ops = make_docker_cluster_ops()
            ops.set_writer_network_alias(cluster_id, current_writer)
        except Exception:
            LOG.debug(
                "failover heal %s: writer alias rebind failed",
                cluster_id, exc_info=True,
            )
        _write_instance_meta(info)
        # Keep failover meta pointing at the same writer + endpoint port.
        endpoint_port = _parse_port(failover_meta.get("endpoint_port")) or preferred
        write_fo = None
        try:
            from localemu.services.rds import provider as _prov

            # Re-save via mysql patch helper if present.
            write_fo = getattr(_prov, "_awsbox_write_failover_meta", None)
        except Exception:
            write_fo = None
        if callable(write_fo):
            write_fo(
                cluster_id,
                current_writer_id=current_writer,
                endpoint_port=int(endpoint_port),
                old_writer_id=cluster_id,
            )
        LOG.info(
            "failover heal %s: promoted writer %s rebuilt on %s (%s)",
            cluster_id, current_writer, info.host_port, region,
        )
    except Exception:
        LOG.warning(
            "failover heal %s: recreate promoted writer %s failed",
            cluster_id, current_writer, exc_info=True,
        )


def _install() -> None:
    from localemu.services.rds.docker import db_manager as db_manager_mod
    from localemu.services.rds.docker.db_manager import DockerDbManager
    from localemu.services.rds import provider
    from localemu.utils.net import dynamic_port_range, port_can_be_bound

    if getattr(DockerDbManager._do_create_db_instance, "_awsbox_host_port", False):
        return

    orig_get_free = db_manager_mod.get_free_tcp_port
    orig_do = DockerDbManager._do_create_db_instance
    orig_create_method = DockerDbManager.create_db_instance
    orig_delete_method = DockerDbManager.delete_db_instance
    orig_create_instance = provider._handle_create_db_instance
    orig_create_cluster = provider._handle_create_db_cluster
    orig_restore_one = provider._restore_one
    orig_dispatcher = provider.RdsDispatcher

    def create_db_instance(self, *args, **kwargs):
        info = orig_create_method(self, *args, **kwargs)
        try:
            _write_instance_meta(info)
        except Exception:
            LOG.debug("failed writing rds host-port meta", exc_info=True)
        return info

    def delete_db_instance(self, db_instance_id: str) -> None:
        try:
            orig_delete_method(self, db_instance_id)
        finally:
            _remove_instance_data_volume(db_instance_id)
            _delete_instance_meta(db_instance_id)

    def _patched_get_free_tcp_port(blocklist=None):
        preferred = _PREFERRED_HOST_PORT.get()
        if preferred is not None:
            if not port_can_be_bound(preferred):
                _PORT_ALLOC_ERROR.set(preferred)
                raise HostPortInUse(preferred)
            try:
                dynamic_port_range.mark_reserved(preferred)
            except ValueError:
                pass
            return int(preferred)
        return orig_get_free(blocklist)

    def _do_create(self, db_instance_id, engine, *args, **kwargs):
        # Host pin: pending map / ContextVar (explicit --port / tag / restore).
        # Upstream ``port`` from CreateDBInstance request Port is also a pin
        # when there is no cluster_id. CreateDBCluster passes moto's engine
        # Port (3306/5432) with cluster_id set — that must stay listen-only.
        preferred = _take_pending_host_port(db_instance_id)
        if preferred is None:
            preferred = _PREFERRED_HOST_PORT.get()
        if preferred is None:
            port = kwargs.get("port") if "port" in kwargs else None
            if port is None and len(args) >= 7:
                port = args[6]
            cluster_id = kwargs.get("cluster_id")
            if port is not None and not cluster_id:
                preferred = _parse_port(port)
        if preferred is not None:
            _ensure_host_port_free(preferred)

        # Re-bind ContextVar on this worker thread so get_free_tcp_port sees it.
        token = _PREFERRED_HOST_PORT.set(preferred)
        try:
            # Force engine-default container listen port.
            if "port" in kwargs:
                kwargs = dict(kwargs)
                kwargs["port"] = None
                return orig_do(self, db_instance_id, engine, *args, **kwargs)
            if len(args) >= 7:
                args_list = list(args)
                args_list[6] = None
                return orig_do(self, db_instance_id, engine, *args_list, **kwargs)
            return orig_do(self, db_instance_id, engine, *args, **kwargs)
        except HostPortInUse:
            raise
        except Exception as exc:
            detail = _bind_conflict_text(exc) if preferred is not None else None
            if detail is not None:
                LOG.warning(
                    "RDS %s: host port %s is held outside LocalEmu (%s)",
                    db_instance_id, preferred, detail,
                )
                _record_bind_conflict(db_instance_id, preferred)
            raise
        finally:
            _PREFERRED_HOST_PORT.reset(token)

    def _handle_create_db_instance(context, request):
        err_token = _PORT_ALLOC_ERROR.set(None)
        preferred = _resolve_preferred_host_port(request)
        db_id = _request_get(request, "DBInstanceIdentifier")
        if preferred is not None:
            _set_pending_host_port(db_id, preferred)
        pref_token = _PREFERRED_HOST_PORT.set(preferred)
        try:
            if preferred is not None:
                try:
                    _ensure_host_port_free(preferred)
                except HostPortInUse as exc:
                    _set_pending_host_port(db_id, None)
                    _raise_port_in_use(exc.port)
                _apply_preferred_to_request(request, preferred)
            result = orig_create_instance(context, request)
            conflict = _take_bind_conflict(db_id)
            if conflict is not None:
                _rollback_instance(context, db_id)
                _raise_port_in_use(conflict)
            _raise_if_port_alloc_failed(preferred)
            return result
        except HostPortInUse as exc:
            _set_pending_host_port(db_id, None)
            _raise_port_in_use(exc.port)
        finally:
            _PREFERRED_HOST_PORT.reset(pref_token)
            _PORT_ALLOC_ERROR.reset(err_token)

    def _handle_create_db_cluster(context, request):
        err_token = _PORT_ALLOC_ERROR.set(None)
        preferred = _resolve_preferred_host_port(request)
        # Writer container id == DBClusterIdentifier. Pending survives the
        # worker-thread hop; ContextVar alone does not. Unpinned clusters
        # still pass moto engine Port (3306/5432) with cluster_id set — that
        # stays listen-only in _do_create.
        cluster_id = _request_get(request, "DBClusterIdentifier")
        if preferred is not None:
            _set_pending_host_port(cluster_id, preferred)
        pref_token = _PREFERRED_HOST_PORT.set(preferred)
        try:
            if preferred is not None:
                try:
                    _ensure_host_port_free(preferred)
                except HostPortInUse as exc:
                    _set_pending_host_port(cluster_id, None)
                    _raise_port_in_use(exc.port)
                _apply_preferred_to_request(request, preferred)
            result = orig_create_cluster(context, request)
            conflict = _take_bind_conflict(cluster_id)
            if conflict is not None:
                _rollback_cluster(context, cluster_id)
                _raise_port_in_use(conflict)
            _raise_if_port_alloc_failed(preferred)
            return result
        except HostPortInUse as exc:
            _set_pending_host_port(cluster_id, None)
            _raise_port_in_use(exc.port)
        finally:
            _PREFERRED_HOST_PORT.reset(pref_token)
            _PORT_ALLOC_ERROR.reset(err_token)

    def _recreate_from_meta(mgr, db_id: str, moto_db, region: str, held, meta) -> str:
        preferred = (
            _parse_port(getattr(moto_db, "port", None))
            or _parse_port(getattr(held, "host_port", None) if held else None)
            or _parse_port((meta or {}).get("host_port"))
        )
        master_pass = ""
        master_user = "admin"
        engine = getattr(moto_db, "engine", None) or "postgres"
        db_name = getattr(moto_db, "db_name", None)
        db_instance_class = getattr(moto_db, "db_instance_class", None) or "db.t3.micro"
        vpc_id = None
        cluster_id = getattr(moto_db, "db_cluster_identifier", None) or getattr(
            moto_db, "cluster_id", None
        )
        is_writer = False
        if held is not None:
            master_pass = getattr(held, "master_password", "") or ""
            master_user = getattr(held, "master_username", None) or "admin"
            engine = getattr(held, "engine", None) or engine
            db_name = getattr(held, "db_name", None) or db_name
            db_instance_class = getattr(held, "db_instance_class", None) or db_instance_class
            vpc_id = getattr(held, "vpc_id", None)
            held_cid = getattr(held, "cluster_id", None)
            if isinstance(held_cid, str) and held_cid:
                cluster_id = held_cid
            is_writer = bool(getattr(held, "is_writer", False))
        if meta:
            if not master_pass:
                pw = meta.get("master_password")
                master_pass = pw if isinstance(pw, str) else ""
            user = meta.get("master_username")
            if isinstance(user, str) and user:
                master_user = user
            eng = meta.get("engine")
            if isinstance(eng, str) and eng:
                engine = eng
            name = meta.get("db_name")
            if isinstance(name, str):
                db_name = name
            cls = meta.get("db_instance_class")
            if isinstance(cls, str) and cls:
                db_instance_class = cls
            vid = meta.get("vpc_id")
            if isinstance(vid, str):
                vpc_id = vid
            meta_cid = meta.get("cluster_id")
            if isinstance(meta_cid, str) and meta_cid:
                cluster_id = meta_cid
            if meta.get("is_writer") is True:
                is_writer = True
        if not master_pass or preferred is None:
            return "failed"
        _set_pending_host_port(db_id, preferred)
        pref_token = _PREFERRED_HOST_PORT.set(preferred)
        try:
            _ensure_host_port_free(preferred, exclude_db_id=db_id)
            create_kwargs = {
                "db_instance_id": db_id,
                "engine": engine,
                "engine_version": getattr(moto_db, "engine_version", None),
                "master_username": master_user,
                "master_password": master_pass,
                "db_name": db_name,
                "allocated_storage": getattr(moto_db, "allocated_storage", 20) or 20,
                "db_instance_class": db_instance_class,
                "port": None,
                "vpc_id": vpc_id,
            }
            if isinstance(cluster_id, str) and cluster_id:
                create_kwargs["cluster_id"] = cluster_id
                create_kwargs["is_writer"] = is_writer
            info = mgr.create_db_instance(**create_kwargs)
            provider._patch_moto_endpoint(moto_db, region, info.host_port)
            for attr in ("status", "db_instance_status"):
                if hasattr(moto_db, attr):
                    try:
                        setattr(moto_db, attr, "available")
                    except Exception:
                        pass
            LOG.info("RDS %s recreated on stable host port %s", db_id, info.host_port)
            return "recreated"
        except Exception:
            LOG.warning("Stable-port recreate failed for RDS %s", db_id, exc_info=True)
            return "failed"
        finally:
            _PREFERRED_HOST_PORT.reset(pref_token)

    def _restore_one(mgr, db_id: str, moto_db, region: str) -> str:
        from localemu.utils.docker_utils import DOCKER_CLIENT

        saved = _parse_port(getattr(moto_db, "port", None))
        name = mgr._container_name(db_id)
        container_gone = False
        try:
            DOCKER_CLIENT.inspect_container(name)
        except Exception:
            container_gone = True

        # Upstream create_db_instance refuses an id still in _instances, so
        # volume-recreate never runs when the manager still holds credentials.
        # Pop the stale entry, keep creds/port (memory or PERSISTENCE meta file).
        if container_gone:
            held = mgr.get_instance_info(db_id)
            meta = _read_instance_meta(db_id)
            with mgr._lock:
                mgr._instances.pop(db_id, None)
            if (held is not None and getattr(held, "master_password", None)) or meta:
                result = _recreate_from_meta(mgr, db_id, moto_db, region, held, meta)
                if result == "recreated":
                    return result
                if held is not None:
                    with mgr._lock:
                        mgr._instances.setdefault(db_id, held)
                return "failed"

        orig_create = mgr.create_db_instance

        def create_db_instance_wrapped(*args, port=None, **kwargs):
            use = _parse_port(port)
            if use is None:
                use = saved
            _set_pending_host_port(db_id, use)
            pref_token = _PREFERRED_HOST_PORT.set(use)
            try:
                # Engine listen stays default; host pin via pending/ContextVar.
                return orig_create(*args, port=None, **kwargs)
            finally:
                _PREFERRED_HOST_PORT.reset(pref_token)

        mgr.create_db_instance = create_db_instance_wrapped
        try:
            return orig_restore_one(mgr, db_id, moto_db, region)
        finally:
            mgr.create_db_instance = orig_create

    def RdsDispatcher(service_model):
        table = orig_dispatcher(service_model)
        table["CreateDBInstance"] = _handle_create_db_instance
        table["CreateDBCluster"] = _handle_create_db_cluster
        return table

    def _rebind_live_dispatch() -> None:
        # PERSISTENCE loads RDS before start.d, freezing the Skeleton table with
        # upstream handlers. Re-point Create* so --port / tags still apply.
        try:
            from localemu.services.plugins import SERVICE_PLUGINS

            svc = SERVICE_PLUGINS.get_service("rds")
            skeleton = getattr(svc, "skeleton", None) if svc is not None else None
            table = getattr(skeleton, "dispatch_table", None)
            if not isinstance(table, dict):
                return
            for op, handler in (
                ("CreateDBInstance", _handle_create_db_instance),
                ("CreateDBCluster", _handle_create_db_cluster),
            ):
                if op in table:
                    table[op] = handler
            LOG.info("rds host-port rebound live CreateDBInstance/CreateDBCluster dispatch")
        except Exception:
            LOG.debug("rds host-port dispatch rebind skipped", exc_info=True)

    db_manager_mod.get_free_tcp_port = _patched_get_free_tcp_port
    DockerDbManager._do_create_db_instance = _do_create
    DockerDbManager.create_db_instance = create_db_instance
    DockerDbManager.delete_db_instance = delete_db_instance
    setattr(DockerDbManager._do_create_db_instance, "_awsbox_host_port", True)
    provider._handle_create_db_instance = _handle_create_db_instance
    provider._handle_create_db_cluster = _handle_create_db_cluster
    provider._restore_one = _restore_one
    provider._INTERCEPTED_OPS["CreateDBInstance"] = _handle_create_db_instance
    provider._INTERCEPTED_OPS["CreateDBCluster"] = _handle_create_db_cluster
    provider.RdsDispatcher = RdsDispatcher
    _rebind_live_dispatch()
    LOG.info("awsbox rds stable host-port patch applied")

    def _docker_volume_exists(volume_name: str) -> bool:
        # Prefer upstream helper when present; DOCKER_CLIENT has no volume API.
        upstream = getattr(provider, "_docker_volume_exists", None)
        if callable(upstream):
            return bool(upstream(volume_name))
        try:
            import docker

            docker.from_env().volumes.get(volume_name)
            return True
        except Exception:
            return False

    def _restore_cluster_writers(mgr) -> None:
        """Resume or volume-recreate Aurora writers (not in moto databases).

        ``_rds_on_after_state_load`` only walks standalone/reader instances.
        Writers are keyed by cluster id; after ``docker rm`` + LocalEmu
        recreate they must be rebuilt against ``localemu-rds-<cid>-data``.
        """
        from localemu.utils.docker_utils import DOCKER_CLIENT
        import moto.backends as mb

        try:
            from localemu.services.rds.cluster_orchestrator import get_orchestrator
            from localemu.services.rds.docker.cluster_init import make_docker_cluster_ops
            from localemu.services.rds.docker.db_manager import (
                cluster_network_name,
                ensure_cluster_network,
            )
        except Exception:
            LOG.warning("aurora writer restore: cluster helpers missing", exc_info=True)
            return

        try:
            rds = mb.get_backend("rds")
        except Exception:
            LOG.warning("aurora writer restore: no moto rds backend", exc_info=True)
            return

        orch = get_orchestrator(make_docker_cluster_ops())
        restored = 0
        for _acct, region_map in list(rds.items()):
            if not isinstance(region_map, dict):
                continue
            for region, backend in list(region_map.items()):
                clusters = getattr(backend, "clusters", None) or {}
                for cid, cluster in list(clusters.items()):
                    name = mgr._container_name(cid)
                    volume_name = f"localemu-rds-{cid}-data"
                    meta = _read_instance_meta(cid)
                    # Post-failover: demoted original writer must not resume
                    # onto the forwarder port (#839).
                    failover_meta = None
                    read_fo = getattr(provider, "_awsbox_read_failover_meta", None)
                    if callable(read_fo):
                        try:
                            failover_meta = read_fo(cid)
                        except Exception:
                            LOG.debug(
                                "failover meta read failed for %s", cid, exc_info=True,
                            )
                    if isinstance(failover_meta, dict):
                        cur = failover_meta.get("current_writer_id")
                        if isinstance(cur, str) and cur and cur != cid:
                            try:
                                _heal_failover_promoted_writer(
                                    mgr, cid, cluster, region, failover_meta,
                                )
                            except Exception:
                                LOG.warning(
                                    "aurora failover promoted-writer heal failed for %s",
                                    cid,
                                    exc_info=True,
                                )
                            restore_fo = getattr(
                                provider, "_awsbox_restore_failover_cluster", None,
                            )
                            if callable(restore_fo):
                                try:
                                    if restore_fo(mgr, cid, cluster, region, failover_meta):
                                        restored += 1
                                        continue
                                except Exception:
                                    LOG.warning(
                                        "aurora failover restore hook failed for %s",
                                        cid,
                                        exc_info=True,
                                    )
                            LOG.warning(
                                "aurora writer %s demoted by failover — skipping "
                                "resume/recreate as writer",
                                cid,
                            )
                            continue

                    exists = False
                    running = False
                    try:
                        inspect = DOCKER_CLIENT.inspect_container(name)
                        exists = True
                        running = bool((inspect.get("State") or {}).get("Running"))
                    except Exception:
                        exists = False

                    if exists and running:
                        held = mgr.get_instance_info(cid)
                        if held is None:
                            try:
                                labels = (inspect.get("Config") or {}).get("Labels") or {}
                                info = mgr._hydrate_from_container(name, labels)
                                if info is not None:
                                    with mgr._lock:
                                        mgr._instances[cid] = info
                            except Exception:
                                LOG.debug(
                                    "hydrate running aurora writer %s failed",
                                    cid,
                                    exc_info=True,
                                )
                        restored += 1
                        continue

                    if exists and not running:
                        try:
                            DOCKER_CLIENT.start_container(name)
                            held = mgr.get_instance_info(cid)
                            if held is None:
                                labels = (
                                    (DOCKER_CLIENT.inspect_container(name).get("Config") or {})
                                    .get("Labels")
                                    or {}
                                )
                                info = mgr._hydrate_from_container(name, labels)
                                if info is not None:
                                    with mgr._lock:
                                        mgr._instances[cid] = info
                            restored += 1
                            LOG.info("aurora writer %s resumed (docker start)", cid)
                            continue
                        except Exception:
                            LOG.warning(
                                "aurora writer %s start failed — trying volume recreate",
                                cid,
                                exc_info=True,
                            )
                            try:
                                DOCKER_CLIENT.remove_container(name, force=True)
                            except Exception:
                                pass

                    if not _docker_volume_exists(volume_name):
                        LOG.warning(
                            "aurora writer %s missing container and volume %s",
                            cid,
                            volume_name,
                        )
                        continue
                    if not meta or not isinstance(meta.get("master_password"), str):
                        LOG.warning(
                            "aurora writer %s: volume present but host-port meta "
                            "missing password — cannot recreate",
                            cid,
                        )
                        continue
                    preferred = _parse_port(meta.get("host_port"))
                    if preferred is None:
                        preferred = _parse_port(getattr(cluster, "port", None))
                    if preferred is None:
                        LOG.warning("aurora writer %s: no host port in meta/cluster", cid)
                        continue
                    master_pass = meta["master_password"]
                    master_user = meta.get("master_username")
                    if not isinstance(master_user, str) or not master_user:
                        master_user = getattr(cluster, "master_username", None) or "admin"
                    engine = meta.get("engine")
                    if not isinstance(engine, str) or not engine:
                        engine = getattr(cluster, "engine", None) or "aurora-mysql"
                    db_name = meta.get("db_name")
                    if not isinstance(db_name, str):
                        db_name = getattr(cluster, "database_name", None) or getattr(
                            cluster, "db_name", None
                        )
                    db_instance_class = meta.get("db_instance_class")
                    if not isinstance(db_instance_class, str) or not db_instance_class:
                        db_instance_class = "db.t3.micro"

                    with mgr._lock:
                        mgr._instances.pop(cid, None)
                    try:
                        ensure_cluster_network(cid)
                        orch.register_cluster(
                            cluster_id=cid,
                            engine=engine,
                            network_name=cluster_network_name(cid),
                            master_username=master_user,
                            master_password=master_pass,
                        )
                        _set_pending_host_port(cid, preferred)
                        pref_token = _PREFERRED_HOST_PORT.set(preferred)
                        try:
                            _ensure_host_port_free(preferred, exclude_db_id=cid)
                            info = mgr.create_db_instance(
                                db_instance_id=cid,
                                engine=engine,
                                engine_version=getattr(cluster, "engine_version", None),
                                master_username=master_user,
                                master_password=master_pass,
                                db_name=db_name if isinstance(db_name, str) else None,
                                allocated_storage=20,
                                db_instance_class=db_instance_class,
                                port=None,
                                cluster_id=cid,
                                is_writer=True,
                            )
                        finally:
                            _PREFERRED_HOST_PORT.reset(pref_token)
                        orch.register_member(
                            cid,
                            cid,
                            is_writer=True,
                            promotion_tier=1,
                            host_port=info.host_port,
                        )
                        # Stamp moto cluster Port for Describe before mysql patch runs.
                        try:
                            if hasattr(cluster, "port"):
                                cluster.port = info.host_port
                        except Exception:
                            pass
                        _write_instance_meta(info)
                        restored += 1
                        LOG.info(
                            "aurora writer %s volume-recreated on host port %s (%s)",
                            cid,
                            info.host_port,
                            region,
                        )
                    except Exception:
                        LOG.warning(
                            "aurora writer %s volume recreate failed",
                            cid,
                            exc_info=True,
                        )

        if restored:
            LOG.info("aurora writers restored after persist load: %d", restored)

    # Persistence reconcile runs before start.d (and may mark volume-only
    # instances incompatible). Re-run with our restore path — in a daemon
    # thread so we do not block Ready while leftover DBs are recreated.
    def _reconcile_after_patch() -> None:
        try:
            mgr = provider._init_db_manager()
            if mgr is not None:
                _restore_cluster_writers(mgr)
            provider._rds_on_after_state_load()
        except Exception:
            LOG.warning("rds host-port post-patch reconcile failed", exc_info=True)

    threading.Thread(
        target=_reconcile_after_patch,
        name="rds-host-port-reconcile",
        daemon=True,
    ).start()


_install()
