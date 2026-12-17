"""Default VPC gets an internet gateway and a 0.0.0.0/0 route, like real AWS.

moto creates the default VPC and its default subnets (MapPublicIpOnLaunch)
but no IGW and only the ``local`` route. The subnets then look public with
no way out, which the architecture map (rightly) reports as fake-public.
Real AWS attaches an IGW to every default VPC and routes 0.0.0.0/0 to it
from the main route table.
"""

from __future__ import annotations

import functools
import logging

LOG = logging.getLogger("localemu.awsbox.ec2_default_vpc_igw")


def _main_route_table(backend, vpc_id: str):
    for table in backend.route_tables.values():
        if table.vpc_id == vpc_id and getattr(table, "main_association_id", None):
            return table
    return None


def _ensure_igw(backend, vpc) -> None:
    for igw in backend.internet_gateways.values():
        if igw.vpc is not None and igw.vpc.id == vpc.id:
            return
    table = _main_route_table(backend, vpc.id)
    if table is None:
        return
    igw = backend.create_internet_gateway()
    backend.attach_internet_gateway(igw.id, vpc.id)
    backend.create_route(
        table.id,
        "0.0.0.0/0",
        gateway_id=igw.id,
    )


def _repair_existing() -> None:
    """Backends built before this patch loaded (startup warm-up) get the same fix."""
    from moto.ec2.models import ec2_backends

    for account in list(ec2_backends.values()):
        for backend in list(account.values()):
            try:
                vpc = backend.get_default_vpc()
                if vpc is not None:
                    _ensure_igw(backend, vpc)
            except Exception:
                LOG.warning("default VPC IGW repair failed", exc_info=True)


def _patch() -> None:
    from moto.ec2.models.vpcs import VPCBackend

    original = VPCBackend.create_default_vpc
    if getattr(original, "_awsbox_default_igw", False):
        return

    @functools.wraps(original)
    def create_default_vpc(self):
        vpc = original(self)
        try:
            _ensure_igw(self, vpc)
        except Exception:
            LOG.warning("default VPC IGW setup failed", exc_info=True)
        return vpc

    create_default_vpc._awsbox_default_igw = True
    VPCBackend.create_default_vpc = create_default_vpc
    _repair_existing()
    LOG.info("awsbox default VPC IGW + route enabled")


_patch()
