"""Describe Endpoint.Address → host.docker.internal (#846).

LocalEmu defaults to ``localhost``, which inside a workload container is the
container itself. Apps that read Address from Describe then fail to reach the
DB even when the published host port and TLS SANs are fine (#835).

Default to ``host.docker.internal`` so:

* awsvpc ECS / Lambda / clients with ``--add-host host.docker.internal:host-gateway``
  dial ``Address:Endpoint.Port`` (published host port)
* the MySQL leaf CN/SAN follows Describe via ``rds_tls._endpoint_hostname``
* ``localhost`` / ``127.0.0.1`` stay on the leaf for host CLI and compat

Host caveat: Docker Desktop / some WSL setups map ``host.docker.internal`` to a
non-loopback address that does not reach published ports. Host clients should
use ``127.0.0.1`` with ``Endpoint.Port``, or put
``127.0.0.1 host.docker.internal`` in ``/etc/hosts`` (see ``.awsbox/rds.hosts``).
Override: ``RDS_PUBLIC_ENDPOINT_HOST=localhost`` (or ``aws-style``).
"""

from __future__ import annotations

import hashlib
import logging
import os
from pathlib import Path

LOG = logging.getLogger("localemu.awsbox.rds_endpoint")

_DEFAULT_HOST = "host.docker.internal"
_HOSTS_PATH = Path("/var/lib/awsbox/rds.hosts")
_HOSTS_MARKER = "# stackwrangler-rds-endpoint (#846)"


def _rds_endpoint_address(db_id: str, region: str) -> str:
    override = os.environ.get("RDS_PUBLIC_ENDPOINT_HOST", "").strip()
    if override == "aws-style":
        hash_hex = hashlib.md5(db_id.encode()).hexdigest()[:7]  # noqa: S324
        return f"{db_id}.{hash_hex}.{region}.rds.amazonaws.com"
    if override:
        return override
    return _DEFAULT_HOST


def _write_hosts_hint() -> None:
    """Publish the host-side mapping hint next to elbv2.hosts."""
    try:
        _HOSTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        body = (
            f"{_HOSTS_MARKER}\n"
            f"# Host CLI: map Address to loopback when Docker's host.docker.internal\n"
            f"# does not reach published RDS ports (common on Docker Desktop / WSL).\n"
            f"# Workloads keep --add-host host.docker.internal:host-gateway.\n"
            f"127.0.0.1 {_DEFAULT_HOST}\n"
        )
        _HOSTS_PATH.write_text(body, encoding="utf-8")
    except OSError:
        LOG.debug("rds.hosts write skipped", exc_info=True)


def _install() -> None:
    from localemu.services.rds import provider

    if getattr(provider._rds_endpoint_address, "_awsbox_rds_endpoint", False):
        return
    setattr(_rds_endpoint_address, "_awsbox_rds_endpoint", True)
    provider._rds_endpoint_address = _rds_endpoint_address
    _write_hosts_hint()
    LOG.info(
        "rds Endpoint.Address default → %s (#846); override RDS_PUBLIC_ENDPOINT_HOST",
        _DEFAULT_HOST,
    )


try:
    _install()
except Exception:
    LOG.exception("rds endpoint host install failed (#846)")
