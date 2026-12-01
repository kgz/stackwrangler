"""Network Firewall policy/rule-group + Firewall Manager stubs (#109 / #441).

moto's networkfirewall covers Create/Describe/List firewall + logging but not
policy/rule-group APIs. Those are stubbed via stub_providers (moto fallthrough
for the rest). FMS has no moto backend — pure stub_providers Put/Get/List/Delete
policy store.

#441 adds a local-only ``EvaluatePacket`` dataplane hook: stateless
``aws:pass`` / ``aws:drop`` MatchAttributes plus a narrow Suricata
``pass``/``drop`` RulesString path. Not real inline VPC interception.
"""

from __future__ import annotations

import ipaddress
import logging
import re
import threading
import uuid

LOG = logging.getLogger("localemu.awsbox.network_firewall_fms")

_LOCK = threading.RLock()
_RULE_GROUPS: dict[tuple[str, str], dict[str, dict]] = {}
_FW_POLICIES: dict[tuple[str, str], dict[str, dict]] = {}
_FMS_POLICIES: dict[tuple[str, str], dict[str, dict]] = {}

_PROTO_NAME_TO_NUM = {
    "ip": None,
    "any": None,
    "tcp": 6,
    "udp": 17,
    "icmp": 1,
    "sctp": 132,
}

# Suricata header: action proto src sport direction dst dport
_SURICATA_HDR = re.compile(
    r"^(?P<action>pass|drop|reject|alert)\s+"
    r"(?P<proto>\S+)\s+"
    r"(?P<src>\S+)\s+(?P<sport>\S+)\s+"
    r"(?P<dir>->|<>)\s+"
    r"(?P<dst>\S+)\s+(?P<dport>\S+)",
    re.IGNORECASE,
)


def _new_id() -> str:
    return str(uuid.uuid4())


def _error(code: str, message: str, status: int = 400):
    from localemu.aws.api import CommonServiceException

    raise CommonServiceException(
        code=code, message=message, status_code=status, sender_fault=True
    )


def _bucket(store: dict, account: str, region: str) -> dict[str, dict]:
    with _LOCK:
        return store.setdefault((account, region), {})


def _host_ip(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    text = (value or "").strip()
    if "/" in text:
        return ipaddress.ip_network(text, strict=False).network_address
    return ipaddress.ip_address(text)


def _cidr_contains(definition: str, ip_text: str) -> bool:
    try:
        net = ipaddress.ip_network(definition.strip(), strict=False)
        return _host_ip(ip_text) in net
    except ValueError:
        return False


def _port_in_ranges(port: int | None, ranges: list | None) -> bool:
    if not ranges:
        return True
    if port is None:
        return False
    for rng in ranges:
        try:
            lo = int(rng.get("FromPort"))
            hi = int(rng.get("ToPort"))
        except (TypeError, ValueError):
            continue
        if lo <= port <= hi:
            return True
    return False


def _suricata_port_match(token: str, port: int | None) -> bool:
    token = (token or "").strip().lower()
    if token in ("any", "[any]"):
        return True
    if port is None:
        return False
    token = token.strip("[]")
    if ":" in token:
        left, _, right = token.partition(":")
        try:
            return int(left) <= port <= int(right)
        except ValueError:
            return False
    try:
        return port == int(token)
    except ValueError:
        return False


def _suricata_addr_match(token: str, ip_text: str) -> bool:
    token = (token or "").strip()
    if token.lower() == "any":
        return True
    token = token.strip("[]")
    if token.startswith("!"):
        return not _cidr_contains(token[1:], ip_text)
    return _cidr_contains(token, ip_text)


def _normalize_action(action: str) -> str:
    raw = (action or "").strip().lower()
    if raw in ("aws:pass", "pass"):
        return "aws:pass"
    if raw in ("aws:drop", "drop"):
        return "aws:drop"
    if raw in ("aws:forward_to_sfe", "forward_to_sfe"):
        return "aws:forward_to_sfe"
    if raw == "reject":
        return "aws:drop"
    if raw == "alert":
        return "aws:pass"
    return action or "aws:pass"


def _match_stateless_rule(rule_def: dict, packet: dict) -> bool:
    attrs = rule_def.get("MatchAttributes") or {}
    srcs = attrs.get("Sources") or []
    dsts = attrs.get("Destinations") or []
    if srcs and not any(
        _cidr_contains(s.get("AddressDefinition") or "", packet["SourceIp"]) for s in srcs
    ):
        return False
    if dsts and not any(
        _cidr_contains(d.get("AddressDefinition") or "", packet["DestinationIp"]) for d in dsts
    ):
        return False
    protos = attrs.get("Protocols") or []
    if protos:
        pkt_proto = packet.get("Protocol")
        if pkt_proto is None or int(pkt_proto) not in {int(p) for p in protos}:
            return False
    if not _port_in_ranges(packet.get("SourcePort"), attrs.get("SourcePorts")):
        return False
    if not _port_in_ranges(packet.get("DestinationPort"), attrs.get("DestinationPorts")):
        return False
    return True


def _eval_stateless_rulesource(rulesource: dict, packet: dict) -> tuple[str, str] | None:
    block = rulesource.get("StatelessRulesAndCustomActions") or {}
    rules = list(block.get("StatelessRules") or [])
    rules.sort(key=lambda r: int(r.get("Priority") or 0))
    for rule in rules:
        rule_def = rule.get("RuleDefinition") or {}
        if not _match_stateless_rule(rule_def, packet):
            continue
        actions = rule_def.get("Actions") or []
        if not actions:
            continue
        return _normalize_action(str(actions[0])), f"priority={rule.get('Priority')}"
    return None


def _eval_suricata_rulestring(rules_string: str, packet: dict) -> tuple[str, str] | None:
    """Action-order: pass, then drop (narrow Suricata subset)."""
    parsed: list[tuple[int, str, str, re.Match[str]]] = []
    action_rank = {"pass": 0, "drop": 1, "reject": 2, "alert": 3}
    for idx, line in enumerate((rules_string or "").splitlines()):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = _SURICATA_HDR.match(line)
        if not m:
            continue
        action = m.group("action").lower()
        parsed.append((action_rank.get(action, 9), idx, action, m))
    parsed.sort(key=lambda t: (t[0], t[1]))
    for _rank, _idx, action, m in parsed:
        proto_tok = m.group("proto").lower()
        want_proto = _PROTO_NAME_TO_NUM.get(proto_tok, None)
        if want_proto is not None:
            pkt_proto = packet.get("Protocol")
            if pkt_proto is None or int(pkt_proto) != want_proto:
                continue
        if not _suricata_addr_match(m.group("src"), packet["SourceIp"]):
            continue
        if not _suricata_addr_match(m.group("dst"), packet["DestinationIp"]):
            continue
        if not _suricata_port_match(m.group("sport"), packet.get("SourcePort")):
            continue
        if not _suricata_port_match(m.group("dport"), packet.get("DestinationPort")):
            continue
        matched = m.group(0).strip()[:120]
        return _normalize_action(action), matched
    return None


def _eval_rule_group_body(body: dict, packet: dict) -> tuple[str, str] | None:
    rulesource = body.get("RulesSource") or {}
    if "StatelessRulesAndCustomActions" in rulesource:
        return _eval_stateless_rulesource(rulesource, packet)
    rules_string = rulesource.get("RulesString")
    if rules_string:
        return _eval_suricata_rulestring(str(rules_string), packet)
    return None


def _packet_from_request(request: dict) -> dict:
    src = request.get("SourceIp") or ""
    dst = request.get("DestinationIp") or ""
    if not src or not dst:
        _error("InvalidRequestException", "SourceIp and DestinationIp are required")
    try:
        _host_ip(str(src))
        _host_ip(str(dst))
    except ValueError as exc:
        _error("InvalidRequestException", f"Invalid IP: {exc}")
    sport = request.get("SourcePort")
    dport = request.get("DestinationPort")
    proto = request.get("Protocol")
    return {
        "SourceIp": str(src),
        "DestinationIp": str(dst),
        "SourcePort": int(sport) if sport not in (None, "") else None,
        "DestinationPort": int(dport) if dport not in (None, "") else None,
        "Protocol": int(proto) if proto not in (None, "") else None,
    }


def _evaluate_packet(context, request):
    """Local-only dataplane probe (#441) — not an AWS public API."""
    packet = _packet_from_request(request)
    rg_bucket = _bucket(_RULE_GROUPS, context.account_id, context.region)
    pol_bucket = _bucket(_FW_POLICIES, context.account_id, context.region)

    rule_group_arn = request.get("RuleGroupArn") or ""
    policy_arn = request.get("FirewallPolicyArn") or ""

    if rule_group_arn:
        entry = rg_bucket.get(rule_group_arn)
        if entry is None:
            _error("ResourceNotFoundException", f"Rule group {rule_group_arn} not found", 404)
        hit = _eval_rule_group_body(entry.get("RuleGroup") or {}, packet)
        if hit is None:
            return {"Action": "aws:pass", "MatchedRule": "implicit-pass-no-match"}
        action, matched = hit
        return {
            "Action": action,
            "MatchedRuleGroupArn": rule_group_arn,
            "MatchedRule": matched,
        }

    if not policy_arn:
        _error(
            "InvalidRequestException",
            "FirewallPolicyArn or RuleGroupArn is required",
        )
    policy_entry = pol_bucket.get(policy_arn)
    if policy_entry is None:
        _error("ResourceNotFoundException", f"Firewall policy {policy_arn} not found", 404)
    policy = policy_entry.get("FirewallPolicy") or {}

    # Stateless rule groups by Priority, then stateful Suricata groups in list order.
    stateless_refs = list(policy.get("StatelessRuleGroupReferences") or [])
    stateless_refs.sort(key=lambda r: int(r.get("Priority") or 0))
    for ref in stateless_refs:
        arn = ref.get("ResourceArn") or ""
        entry = rg_bucket.get(arn)
        if entry is None:
            continue
        hit = _eval_rule_group_body(entry.get("RuleGroup") or {}, packet)
        if hit is not None:
            action, matched = hit
            return {
                "Action": action,
                "MatchedRuleGroupArn": arn,
                "MatchedRule": matched,
            }

    for ref in policy.get("StatefulRuleGroupReferences") or []:
        arn = ref.get("ResourceArn") or ""
        entry = rg_bucket.get(arn)
        if entry is None:
            continue
        hit = _eval_rule_group_body(entry.get("RuleGroup") or {}, packet)
        if hit is not None:
            action, matched = hit
            return {
                "Action": action,
                "MatchedRuleGroupArn": arn,
                "MatchedRule": matched,
            }

    defaults = policy.get("StatelessDefaultActions") or ["aws:pass"]
    return {
        "Action": _normalize_action(str(defaults[0])),
        "MatchedRule": "StatelessDefaultActions",
    }


def _inject_evaluate_packet_model() -> None:
    """Register local-only EvaluatePacket on the shared botocore service description."""
    from localemu.aws.spec import load_service

    model = load_service("network-firewall")
    desc = model._service_description
    if "EvaluatePacket" in desc.get("operations", {}):
        return
    shapes = desc.setdefault("shapes", {})
    shapes["EvaluatePacketRequest"] = {
        "type": "structure",
        "required": ["SourceIp", "DestinationIp"],
        "members": {
            "FirewallPolicyArn": {"shape": "ResourceArn"},
            "RuleGroupArn": {"shape": "ResourceArn"},
            "SourceIp": {"shape": "AddressDefinition"},
            "DestinationIp": {"shape": "AddressDefinition"},
            "SourcePort": {"shape": "Port"},
            "DestinationPort": {"shape": "Port"},
            "Protocol": {"shape": "ProtocolNumber"},
        },
    }
    shapes["EvaluatePacketResponse"] = {
        "type": "structure",
        "members": {
            "Action": {"shape": "CollectionMember_String"},
            "MatchedRuleGroupArn": {"shape": "ResourceArn"},
            "MatchedRule": {"shape": "CollectionMember_String"},
        },
    }
    desc.setdefault("operations", {})["EvaluatePacket"] = {
        "name": "EvaluatePacket",
        "http": {"method": "POST", "requestUri": "/"},
        "input": {"shape": "EvaluatePacketRequest"},
        "output": {"shape": "EvaluatePacketResponse"},
        "documentation": "stackwrangler local-only packet evaluation (#441)",
    }
    LOG.info("injected local EvaluatePacket into network-firewall service model")

# ---- Network Firewall rule group / firewall policy --------------------------


def _create_rule_group(context, request):
    name = request.get("RuleGroupName") or ""
    type_ = request.get("Type") or ""
    if not name or not type_:
        _error("InvalidRequestException", "RuleGroupName and Type are required")
    bucket = _bucket(_RULE_GROUPS, context.account_id, context.region)
    if any(e["RuleGroupResponse"]["RuleGroupName"] == name for e in bucket.values()):
        _error("InvalidRequestException", f"Rule group {name} already exists")
    rg_id = _new_id()
    arn = (
        f"arn:aws:network-firewall:{context.region}:{context.account_id}"
        f":rulegroup/{name}"
    )
    body = dict(request.get("RuleGroup") or {})
    rules = request.get("Rules")
    if rules and "RulesSource" not in body:
        body = {**body, "RulesSource": {"RulesString": rules}}
    entry = {
        "RuleGroup": body,
        "RuleGroupResponse": {
            "RuleGroupArn": arn,
            "RuleGroupName": name,
            "RuleGroupId": rg_id,
            "Description": request.get("Description") or "",
            "Type": type_,
            "Capacity": int(request.get("Capacity") or 0),
            "RuleGroupStatus": "ACTIVE",
            "Tags": request.get("Tags") or [],
            "ConsumedCapacity": int(request.get("Capacity") or 0),
            "NumberOfAssociations": 0,
        },
        "UpdateToken": _new_id(),
    }
    with _LOCK:
        bucket[arn] = entry
    return {
        "UpdateToken": entry["UpdateToken"],
        "RuleGroupResponse": entry["RuleGroupResponse"],
    }


def _find_rule_group(bucket: dict[str, dict], request) -> dict:
    arn = request.get("RuleGroupArn")
    name = request.get("RuleGroupName")
    type_ = request.get("Type")
    if arn and arn in bucket:
        return bucket[arn]
    for entry in bucket.values():
        resp = entry["RuleGroupResponse"]
        if resp["RuleGroupName"] == name and (type_ is None or resp.get("Type") == type_):
            return entry
    _error(
        "ResourceNotFoundException",
        f"Rule group {arn or name} not found",
        404,
    )


def _describe_rule_group(context, request):
    bucket = _bucket(_RULE_GROUPS, context.account_id, context.region)
    entry = _find_rule_group(bucket, request)
    return {
        "UpdateToken": entry["UpdateToken"],
        "RuleGroup": entry["RuleGroup"],
        "RuleGroupResponse": entry["RuleGroupResponse"],
    }


def _list_rule_groups(context, request):
    del request
    bucket = _bucket(_RULE_GROUPS, context.account_id, context.region)
    return {
        "RuleGroups": [
            {
                "Name": e["RuleGroupResponse"]["RuleGroupName"],
                "Arn": e["RuleGroupResponse"]["RuleGroupArn"],
            }
            for e in bucket.values()
        ]
    }


def _delete_rule_group(context, request):
    bucket = _bucket(_RULE_GROUPS, context.account_id, context.region)
    entry = _find_rule_group(bucket, request)
    arn = entry["RuleGroupResponse"]["RuleGroupArn"]
    with _LOCK:
        del bucket[arn]
    return {"RuleGroupResponse": entry["RuleGroupResponse"]}


def _create_firewall_policy(context, request):
    name = request.get("FirewallPolicyName") or ""
    if not name:
        _error("InvalidRequestException", "FirewallPolicyName is required")
    bucket = _bucket(_FW_POLICIES, context.account_id, context.region)
    if any(
        e["FirewallPolicyResponse"]["FirewallPolicyName"] == name for e in bucket.values()
    ):
        _error("InvalidRequestException", f"Firewall policy {name} already exists")
    policy_id = _new_id()
    arn = (
        f"arn:aws:network-firewall:{context.region}:{context.account_id}"
        f":firewall-policy/{name}"
    )
    entry = {
        "FirewallPolicy": dict(request.get("FirewallPolicy") or {}),
        "FirewallPolicyResponse": {
            "FirewallPolicyName": name,
            "FirewallPolicyArn": arn,
            "FirewallPolicyId": policy_id,
            "Description": request.get("Description") or "",
            "FirewallPolicyStatus": "ACTIVE",
            "Tags": request.get("Tags") or [],
            "NumberOfAssociations": 0,
        },
        "UpdateToken": _new_id(),
    }
    with _LOCK:
        bucket[arn] = entry
    return {
        "UpdateToken": entry["UpdateToken"],
        "FirewallPolicyResponse": entry["FirewallPolicyResponse"],
    }


def _find_firewall_policy(bucket: dict[str, dict], request) -> dict:
    arn = request.get("FirewallPolicyArn")
    name = request.get("FirewallPolicyName")
    if arn and arn in bucket:
        return bucket[arn]
    for entry in bucket.values():
        if entry["FirewallPolicyResponse"]["FirewallPolicyName"] == name:
            return entry
    _error(
        "ResourceNotFoundException",
        f"Firewall policy {arn or name} not found",
        404,
    )


def _describe_firewall_policy(context, request):
    bucket = _bucket(_FW_POLICIES, context.account_id, context.region)
    entry = _find_firewall_policy(bucket, request)
    return {
        "UpdateToken": entry["UpdateToken"],
        "FirewallPolicyResponse": entry["FirewallPolicyResponse"],
        "FirewallPolicy": entry["FirewallPolicy"],
    }


def _list_firewall_policies(context, request):
    del request
    bucket = _bucket(_FW_POLICIES, context.account_id, context.region)
    return {
        "FirewallPolicies": [
            {
                "Name": e["FirewallPolicyResponse"]["FirewallPolicyName"],
                "Arn": e["FirewallPolicyResponse"]["FirewallPolicyArn"],
            }
            for e in bucket.values()
        ]
    }


def _delete_firewall_policy(context, request):
    bucket = _bucket(_FW_POLICIES, context.account_id, context.region)
    entry = _find_firewall_policy(bucket, request)
    arn = entry["FirewallPolicyResponse"]["FirewallPolicyArn"]
    with _LOCK:
        del bucket[arn]
    return {"FirewallPolicyResponse": entry["FirewallPolicyResponse"]}


def _install_networkfirewall_ops() -> None:
    from localemu.services import stub_providers

    _inject_evaluate_packet_model()
    ops = stub_providers._OPS.setdefault("network-firewall", {})
    ops.update(
        {
            "CreateRuleGroup": _create_rule_group,
            "DescribeRuleGroup": _describe_rule_group,
            "ListRuleGroups": _list_rule_groups,
            "DeleteRuleGroup": _delete_rule_group,
            "CreateFirewallPolicy": _create_firewall_policy,
            "DescribeFirewallPolicy": _describe_firewall_policy,
            "ListFirewallPolicies": _list_firewall_policies,
            "DeleteFirewallPolicy": _delete_firewall_policy,
            "EvaluatePacket": _evaluate_packet,
        }
    )
    stub_providers._HAS_MOTO_BACKEND.add("network-firewall")
    LOG.info(
        "awsbox network-firewall policy/rule-group + EvaluatePacket stub_providers ops registered"
    )


def _ensure_evaluate_packet_on_skeleton() -> None:
    """If the service was already built, ensure EvaluatePacket is dispatchable."""
    try:
        from localemu.services.plugins import SERVICE_PLUGINS

        svc = SERVICE_PLUGINS.require("network-firewall")
    except Exception as exc:
        LOG.warning("EvaluatePacket skeleton ensure skipped: %s", exc)
        return
    skeleton = getattr(svc, "skeleton", None)
    if skeleton is None:
        return
    table = getattr(skeleton, "dispatch_table", None)
    if not isinstance(table, dict):
        return
    if "EvaluatePacket" in table:
        return

    def _dispatch(context, request):
        return _evaluate_packet(context, request)

    table["EvaluatePacket"] = _dispatch
    # Keep the skeleton's service model aware of the op for JSON parsing.
    try:
        model = skeleton.service
        desc = model._service_description
        if "EvaluatePacket" not in desc.get("operations", {}):
            _inject_evaluate_packet_model()
        # Drop cached operation_names so the new op is visible.
        cache = getattr(model, "__dict__", None)
        if isinstance(cache, dict):
            cache.pop("operation_names", None)
    except Exception as exc:
        LOG.warning("EvaluatePacket model refresh failed: %s", exc)
    LOG.info("EvaluatePacket patched onto existing network-firewall skeleton")

# ---- FMS --------------------------------------------------------------------


def _fms_put_policy(context, request):
    policy_in = dict(request.get("Policy") or {})
    name = policy_in.get("PolicyName") or ""
    if not name:
        _error("InvalidInputException", "Policy.PolicyName is required")
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    existing_id = policy_in.get("PolicyId")
    policy_id = existing_id if existing_id and existing_id in bucket else _new_id()
    token = _new_id()
    policy = {
        **policy_in,
        "PolicyId": policy_id,
        "PolicyName": name,
        "PolicyUpdateToken": token,
        "PolicyStatus": policy_in.get("PolicyStatus") or "ACTIVE",
    }
    arn = f"arn:aws:fms:{context.region}:{context.account_id}:policy/{policy_id}"
    with _LOCK:
        bucket[policy_id] = {"Policy": policy, "PolicyArn": arn}
    return {"Policy": policy, "PolicyArn": arn}


def _fms_get_policy(context, request):
    policy_id = request.get("PolicyId") or ""
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    found = bucket.get(policy_id)
    if found is None:
        _error("ResourceNotFoundException", f"Policy {policy_id} not found", 404)
    return {"Policy": dict(found["Policy"]), "PolicyArn": found["PolicyArn"]}


def _fms_list_policies(context, request):
    del request
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    summaries = []
    for item in bucket.values():
        p = item["Policy"]
        summaries.append(
            {
                "PolicyArn": item["PolicyArn"],
                "PolicyId": p["PolicyId"],
                "PolicyName": p.get("PolicyName"),
                "ResourceType": p.get("ResourceType"),
                "RemediationEnabled": p.get("RemediationEnabled", False),
                "SecurityServiceType": (p.get("SecurityServicePolicyData") or {}).get(
                    "Type"
                ),
            }
        )
    return {"PolicyList": summaries}


def _fms_delete_policy(context, request):
    policy_id = request.get("PolicyId") or ""
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    with _LOCK:
        if policy_id not in bucket:
            _error("ResourceNotFoundException", f"Policy {policy_id} not found", 404)
        del bucket[policy_id]
    return {}


def _fms_list_apps_lists(context, request):
    del context, request
    return {"AppsLists": []}


def _install_fms_ops() -> None:
    from localemu.services import stub_providers

    ops = stub_providers._OPS.setdefault("fms", {})
    ops.update(
        {
            "PutPolicy": _fms_put_policy,
            "GetPolicy": _fms_get_policy,
            "ListPolicies": _fms_list_policies,
            "DeletePolicy": _fms_delete_policy,
            "ListAppsLists": _fms_list_apps_lists,
        }
    )
    LOG.info("awsbox fms stub_providers ops registered")


# ---- Register LocalEmu service plugins --------------------------------------


def _register_plugin(api: str, create_service) -> None:
    import threading

    from plux import PluginSpec
    from plux.runtime.manager import PluginContainer

    from localemu.services.plugins import (
        PLUGIN_NAMESPACE,
        SERVICE_PLUGINS,
        ServicePluginAdapter,
    )
    from localemu.utils.bootstrap import get_enabled_apis, get_preloaded_services

    plugin_name = f"{api}:default"
    pm = SERVICE_PLUGINS.plugin_manager
    if plugin_name in pm._plugins:
        LOG.info("plugin %s already present", plugin_name)
        return

    def factory():
        return ServicePluginAdapter(api=api, create_service=create_service)

    spec = PluginSpec(PLUGIN_NAMESPACE, plugin_name, factory=factory)
    container = PluginContainer()
    container.lock = threading.RLock()
    container.name = plugin_name
    container.plugin_spec = spec
    pm._plugins[plugin_name] = container
    SERVICE_PLUGINS._api_provider_specs = None
    get_enabled_apis.cache_clear()
    get_preloaded_services.cache_clear()
    LOG.info("registered LocalEmu plugin %s", plugin_name)


def _create_networkfirewall_service():
    from localemu.services.stub_providers import create_stub_service

    return create_stub_service("network-firewall")


def _create_fms_service():
    from localemu.services.stub_providers import create_stub_service

    return create_stub_service("fms")


def _install() -> None:
    _install_networkfirewall_ops()
    _install_fms_ops()
    _register_plugin("network-firewall", _create_networkfirewall_service)
    _register_plugin("fms", _create_fms_service)
    try:
        from localemu.services.plugins import SERVICE_PLUGINS

        for api in ("network-firewall", "fms"):
            try:
                SERVICE_PLUGINS.require(api)
            except Exception as exc:
                LOG.warning("eager require %s failed (lazy load ok): %s", api, exc)
    except Exception as exc:
        LOG.warning("service require skipped: %s", exc)
    _ensure_evaluate_packet_on_skeleton()


_install()