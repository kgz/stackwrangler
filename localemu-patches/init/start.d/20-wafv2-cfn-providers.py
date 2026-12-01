"""Register CFN providers for AWS::WAFv2::WebACL / WebACLAssociation (#325)."""

from __future__ import annotations

import logging
import sys
import threading

LOG = logging.getLogger("localemu.awsbox.wafv2_cfn")

_AWSBOX_WAFV2 = "/opt/awsbox/wafv2"


def _register_provider(type_name: str, provider_cls: type) -> None:
    from plux import PluginSpec
    from plux.runtime.manager import PluginContainer

    from localemu.services.cloudformation.resource_provider import (
        CloudFormationResourceProviderPlugin,
        plugin_manager,
    )

    if plugin_manager.exists(type_name):
        LOG.info("CFN provider %s already registered", type_name)
        return

    class _Plugin(CloudFormationResourceProviderPlugin):
        name = type_name

        def __init__(self) -> None:
            self.factory: type | None = None

        def load(self) -> None:
            self.factory = provider_cls

    spec = PluginSpec(
        CloudFormationResourceProviderPlugin.namespace,
        type_name,
        factory=_Plugin,
    )
    container = PluginContainer()
    container.lock = threading.RLock()
    container.name = type_name
    container.plugin_spec = spec
    plugin_manager._plugins[type_name] = container
    LOG.info("registered CFN provider %s", type_name)


def _patch() -> None:
    if _AWSBOX_WAFV2 not in sys.path:
        sys.path.insert(0, _AWSBOX_WAFV2)
    from awsbox_wafv2_cfn import PROVIDERS

    for type_name, provider_cls in PROVIDERS.items():
        _register_provider(type_name, provider_cls)


_patch()
