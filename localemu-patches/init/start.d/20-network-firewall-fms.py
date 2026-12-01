"""Network Firewall policy/rule-group + Firewall Manager stubs (#109 / #442).

moto's networkfirewall covers Create/Describe/List firewall + logging but not
policy/rule-group APIs. Those are stubbed via stub_providers (moto fallthrough
for the rest). FMS has no moto backend — stub_providers Put/Get/List/Delete
policy store. PutPolicy with SECURITY_GROUPS_COMMON fans out a managed SG into
IncludeMap member accounts (local multi-account). No packet filtering.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import uuid
from datetime import datetime, timezone

LOG = logging.getLogger("localemu.awsbox.network_firewall_fms")

_LOCK = threading.RLock()
_RULE_GROUPS: dict[tuple[str, str], dict[str, dict]] = {}
_FW_POLICIES: dict[tuple[str, str], dict[str, dict]] = {}
_FMS_POLICIES: dict[tuple[str, str], dict[str, dict]] = {}
_ACCOUNT_RE = re.compile(r"\d{12}")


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
        }
    )
    stub_providers._HAS_MOTO_BACKEND.add("network-firewall")
    LOG.info("awsbox network-firewall policy/rule-group stub_providers ops registered")


# ---- FMS --------------------------------------------------------------------


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _configured_accounts() -> list[str]:
    raw = (
        os.environ.get("STACKWRANGLER_ACCOUNT_IDS")
        or os.environ.get("AWSBOX_ACCOUNT_IDS")
        or ""
    )
    accounts: list[str] = []
    for part in raw.split(","):
        item = part.strip()
        if not item:
            continue
        _key, sep, account = item.partition("=")
        account = account.strip()
        if sep and _ACCOUNT_RE.fullmatch(account) and account not in accounts:
            accounts.append(account)
    return accounts


def _map_accounts(mapping: object, key: str = "ACCOUNT") -> list[str]:
    if not isinstance(mapping, dict):
        return []
    values = mapping.get(key) or mapping.get(key.lower()) or []
    if isinstance(values, str):
        values = [values]
    if not isinstance(values, list):
        return []
    out: list[str] = []
    for item in values:
        text = str(item).strip()
        if _ACCOUNT_RE.fullmatch(text) and text not in out:
            out.append(text)
    return out


def _member_accounts(policy: dict, admin_account: str) -> list[str]:
    include = _map_accounts(policy.get("IncludeMap"))
    exclude = set(_map_accounts(policy.get("ExcludeMap")))
    if not include:
        include = _configured_accounts()
    members: list[str] = []
    for account in include:
        if account == admin_account or account in exclude:
            continue
        if account not in members:
            members.append(account)
    return members


def _security_service_type(policy: dict) -> str:
    data = policy.get("SecurityServicePolicyData") or {}
    return str(data.get("Type") or "")


def _managed_service_data(policy: dict) -> dict:
    data = policy.get("SecurityServicePolicyData") or {}
    raw = data.get("ManagedServiceData")
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return {}
        if isinstance(parsed, dict):
            return parsed
    return {}


def _sg_spec(policy: dict) -> tuple[str, str]:
    managed = _managed_service_data(policy)
    name = str(managed.get("securityGroupName") or "").strip()
    if not name:
        groups = managed.get("securityGroups")
        if isinstance(groups, list) and groups:
            first = groups[0] if isinstance(groups[0], dict) else {}
            name = str(first.get("name") or first.get("groupName") or "").strip()
    if not name:
        safe = re.sub(r"[^A-Za-z0-9_-]+", "-", str(policy.get("PolicyName") or "fms"))
        name = f"FMManaged-{safe}"[:255]
    description = str(
        managed.get("securityGroupDescription")
        or managed.get("description")
        or f"FMS managed security group for {policy.get('PolicyName')}"
    )[:255]
    return name, description


def _ec2_backend(account_id: str, region: str):
    from moto.ec2.models import ec2_backends

    return ec2_backends[account_id][region]


def _find_managed_sg(backend, policy_id: str):
    """Return SG tagged for this FMS policy only — never match on name alone."""
    for sg in backend.describe_security_groups():
        tags = {}
        for entry in getattr(sg, "get_tags", lambda: [])() or []:
            key = entry.get("key") if isinstance(entry, dict) else getattr(entry, "key", None)
            value = (
                entry.get("value") if isinstance(entry, dict) else getattr(entry, "value", None)
            )
            if key:
                tags[str(key)] = str(value)
        if tags.get("fms-policy-id") == policy_id:
            return sg
    return None


def _ensure_member_security_group(
    *,
    admin_account: str,
    member_account: str,
    region: str,
    policy: dict,
) -> dict:
    policy_id = policy["PolicyId"]
    name, description = _sg_spec(policy)
    backend = _ec2_backend(member_account, region)
    existing = _find_managed_sg(backend, policy_id)
    if existing is not None:
        sg_id = existing.id
    else:
        tags = {
            "fms-policy-id": policy_id,
            "fms-managed": "true",
            "fms-admin-account": admin_account,
            "Name": name,
        }
        sg = backend.create_security_group(name, description, tags=tags)
        sg_id = sg.id
    arn = f"arn:aws:ec2:{region}:{member_account}:security-group/{sg_id}"
    return {
        "MemberAccount": member_account,
        "ResourceId": sg_id,
        "ResourceType": "AWS::EC2::SecurityGroup",
        "ResourceArn": arn,
        "ComplianceStatus": "COMPLIANT",
    }


def _teardown_managed_resources(region: str, managed: list[dict]) -> None:
    for item in managed:
        account = item.get("MemberAccount")
        resource_id = item.get("ResourceId")
        resource_type = item.get("ResourceType")
        if not account or not resource_id:
            continue
        if resource_type != "AWS::EC2::SecurityGroup":
            continue
        try:
            backend = _ec2_backend(str(account), region)
            backend.delete_security_group(group_id=str(resource_id))
        except Exception as exc:
            LOG.debug(
                "fms teardown sg %s in %s failed: %s", resource_id, account, exc
            )


def _enforce_security_groups_common(
    context, policy: dict, previous: list[dict] | None
) -> list[dict]:
    members = _member_accounts(policy, context.account_id)
    if not members:
        LOG.info(
            "fms policy %s SECURITY_GROUPS_COMMON: no member accounts in scope",
            policy.get("PolicyId"),
        )
        return []
    keep_accounts = set(members)
    stale = [
        item
        for item in (previous or [])
        if item.get("MemberAccount") not in keep_accounts
    ]
    _teardown_managed_resources(context.region, stale)
    managed: list[dict] = []
    for account in members:
        try:
            managed.append(
                _ensure_member_security_group(
                    admin_account=context.account_id,
                    member_account=account,
                    region=context.region,
                    policy=policy,
                )
            )
        except Exception as exc:
            LOG.warning(
                "fms enforce SG in account %s failed: %s", account, exc, exc_info=True
            )
            managed.append(
                {
                    "MemberAccount": account,
                    "ResourceId": "",
                    "ResourceType": "AWS::EC2::SecurityGroup",
                    "ResourceArn": "",
                    "ComplianceStatus": "NON_COMPLIANT",
                    "Issue": str(exc),
                }
            )
    return managed


def _enforce_policy(context, policy: dict, previous: list[dict] | None) -> list[dict]:
    service_type = _security_service_type(policy)
    if service_type != "SECURITY_GROUPS_COMMON":
        return list(previous or [])
    resource_type = str(policy.get("ResourceType") or "AWS::EC2::SecurityGroup")
    if resource_type != "AWS::EC2::SecurityGroup":
        LOG.info(
            "fms policy %s type %s resource %s: no local enforcement",
            policy.get("PolicyId"),
            service_type,
            resource_type,
        )
        return list(previous or [])
    return _enforce_security_groups_common(context, policy, previous)


def _fms_put_policy(context, request):
    policy_in = dict(request.get("Policy") or {})
    name = policy_in.get("PolicyName") or ""
    if not name:
        _error("InvalidInputException", "Policy.PolicyName is required")
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    existing_id = policy_in.get("PolicyId")
    previous: list[dict] = []
    if existing_id and existing_id in bucket:
        previous = list(bucket[existing_id].get("ManagedResources") or [])
        policy_id = existing_id
    else:
        policy_id = _new_id()
    token = _new_id()
    policy = {
        **policy_in,
        "PolicyId": policy_id,
        "PolicyName": name,
        "PolicyUpdateToken": token,
        "PolicyStatus": policy_in.get("PolicyStatus") or "ACTIVE",
    }
    if "ResourceType" not in policy and _security_service_type(policy) == (
        "SECURITY_GROUPS_COMMON"
    ):
        policy["ResourceType"] = "AWS::EC2::SecurityGroup"
    managed = _enforce_policy(context, policy, previous)
    arn = f"arn:aws:fms:{context.region}:{context.account_id}:policy/{policy_id}"
    with _LOCK:
        bucket[policy_id] = {
            "Policy": policy,
            "PolicyArn": arn,
            "ManagedResources": managed,
            "LastUpdated": _utc_now(),
        }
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
        entry = bucket.pop(policy_id)
    _teardown_managed_resources(context.region, list(entry.get("ManagedResources") or []))
    return {}


def _fms_list_apps_lists(context, request):
    del context, request
    return {"AppsLists": []}


def _fms_list_compliance_status(context, request):
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    policy_id = request.get("PolicyId") or ""
    items = []
    for entry in bucket.values():
        policy = entry["Policy"]
        if policy_id and policy.get("PolicyId") != policy_id:
            continue
        managed = entry.get("ManagedResources") or []
        members = managed or [
            {"MemberAccount": account, "ComplianceStatus": "COMPLIANT"}
            for account in _member_accounts(policy, context.account_id)
        ]
        if not members:
            members = [{"MemberAccount": context.account_id, "ComplianceStatus": "COMPLIANT"}]
        for resource in members:
            status = resource.get("ComplianceStatus") or "COMPLIANT"
            evaluation = {
                "ComplianceStatus": status,
                "EvaluationLimitExceeded": False,
            }
            if resource.get("ResourceId"):
                evaluation["Violator"] = {
                    "ResourceId": resource.get("ResourceId"),
                    "ResourceType": resource.get("ResourceType")
                    or "AWS::EC2::SecurityGroup",
                    "ViolationReason": "NO_VIOLATION"
                    if status == "COMPLIANT"
                    else "RESOURCE_MISSING",
                }
            items.append(
                {
                    "PolicyOwner": context.account_id,
                    "PolicyId": policy.get("PolicyId"),
                    "PolicyName": policy.get("PolicyName"),
                    "MemberAccount": resource.get("MemberAccount"),
                    "EvaluationResults": [evaluation],
                    "LastUpdated": entry.get("LastUpdated") or _utc_now(),
                    "IssueInfoMap": {},
                }
            )
    return {"PolicyComplianceStatusList": items}


def _fms_get_compliance_detail(context, request):
    policy_id = request.get("PolicyId") or ""
    member = request.get("MemberAccount") or ""
    bucket = _bucket(_FMS_POLICIES, context.account_id, context.region)
    found = bucket.get(policy_id)
    if found is None:
        _error("ResourceNotFoundException", f"Policy {policy_id} not found", 404)
    managed = [
        item
        for item in (found.get("ManagedResources") or [])
        if not member or item.get("MemberAccount") == member
    ]
    violators = []
    for item in managed:
        status = item.get("ComplianceStatus") or "COMPLIANT"
        if status != "COMPLIANT":
            violators.append(
                {
                    "ResourceId": item.get("ResourceId") or "",
                    "ResourceType": item.get("ResourceType")
                    or "AWS::EC2::SecurityGroup",
                    "ViolationReason": "RESOURCE_MISSING",
                }
            )
    target_member = member or (managed[0].get("MemberAccount") if managed else "")
    return {
        "PolicyComplianceDetail": {
            "PolicyOwner": context.account_id,
            "PolicyId": policy_id,
            "MemberAccount": target_member,
            "Violators": violators,
            "EvaluationLimitExceeded": False,
            "IssueInfoMap": {},
        }
    }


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
            "ListComplianceStatus": _fms_list_compliance_status,
            "GetComplianceDetail": _fms_get_compliance_detail,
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


_install()
