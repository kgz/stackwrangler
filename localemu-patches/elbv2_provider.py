"""Custom ELBv2 provider for LocalEmu.

Goes beyond Moto's state-only stub by running real HTTP listeners that
reverse-proxy to registered targets, plus active TCP health checking.

Operations intercepted:
  - CreateLoadBalancer        : normalize DNS name, track LB in router
  - CreateTargetGroup         : register TG in router
  - RegisterTargets           : add targets to router
  - DeregisterTargets         : remove targets from router
  - CreateListener            : start an actual HTTP listener (for HTTP ALBs);
                                binds even when the default action is
                                fixed-response/redirect (#767)
  - ModifyListener            : reload ACM TLS material when default Certificates
                                change; update DefaultActions without rebinding (#767)
  - AddListenerCertificates   : reload only if the default cert actually changes
                                (first attach on a cert-less listener; never SNI flip)
  - RemoveListenerCertificates: reload when the default changes or is cleared
                                (secondary Remove must not flip the handshake)
  - DeleteListener            : stop the HTTP listener
  - DescribeLoadBalancers     : ensure DNS names match what we emit
  - DescribeTargetHealth      : return real TCP-probe-derived health
  - CreateRule / ModifyRule / DescribeRules : persist + apply Transforms
                                (url-rewrite / host-header-rewrite; #766/#816)

All other operations (tags, SSL policies, attributes, NLB details,
etc.) fall through to Moto via `_proxy_moto`.
"""

from __future__ import annotations

import hashlib
import logging

from localemu.aws.api import RequestContext, ServiceRequest, ServiceResponse
from localemu.aws.skeleton import DispatchTable, Skeleton
from localemu.services.elbv2.listener_router import TargetGroup, get_router
from localemu.services.moto import _proxy_moto, call_moto
from localemu.services.plugins import Service, ServiceLifecycleHook

LOG = logging.getLogger(__name__)


def _lb_dns_name(name: str, region: str) -> str:
    """AWS-style ALB DNS: {name}-{16-hex}.{region}.elb.amazonaws.com."""
    suffix = hashlib.md5(name.encode()).hexdigest()[:16]  # noqa: S324
    return f"{name}-{suffix}.{region}.elb.amazonaws.com"


def _subnet_vpc_id(subnet_id: str, account_id: str, region: str) -> str:
    if not subnet_id:
        return ""
    try:
        import moto.backends as moto_backends

        ec2 = moto_backends.get_backend("ec2")[account_id][region]
    except Exception:
        LOG.debug("elbv2: no ec2 backend for %s/%s", account_id, region, exc_info=True)
        return ""
    subnet = None
    subnets = getattr(ec2, "subnets", None)
    if isinstance(subnets, dict):
        subnet = subnets.get(subnet_id)
        if subnet is None:
            for entry in subnets.values():
                if isinstance(entry, dict) and subnet_id in entry:
                    subnet = entry[subnet_id]
                    break
    if subnet is None:
        getter = getattr(ec2, "get_subnet", None)
        if callable(getter):
            try:
                subnet = getter(subnet_id)
            except Exception:
                subnet = None
    if subnet is None:
        return ""
    vpc_id = getattr(subnet, "vpc_id", "") or ""
    if hasattr(vpc_id, "id"):
        vpc_id = vpc_id.id
    return str(vpc_id or "")


def _vpc_networks_from_lb(lb: dict, account_id: str, region: str) -> list[str]:
    nets: list[str] = []
    for az in lb.get("AvailabilityZones") or []:
        subnet_id = str(az.get("SubnetId") or "")
        vpc_id = _subnet_vpc_id(subnet_id, account_id, region)
        if not vpc_id:
            continue
        name = f"localemu-vpc-{vpc_id}"
        if name not in nets:
            nets.append(name)
    return nets


def _sync_lb_sg_membership(
    lb: dict, account_id: str, region: str, vpc_networks: list[str]
) -> None:
    """Register LocalEmu's VPC IP as a member of the LB security groups (#768)."""
    try:
        from localemu.services.ec2.docker import sg_enforcement

        subnet_id = ""
        for az in lb.get("AvailabilityZones") or []:
            subnet_id = str(az.get("SubnetId") or "")
            if subnet_id:
                break
        sg_enforcement.sync_load_balancer_membership(
            lb_arn=str(lb.get("LoadBalancerArn") or ""),
            sg_ids=[str(sg) for sg in (lb.get("SecurityGroups") or []) if sg],
            vpc_networks=vpc_networks,
            account_id=account_id,
            region=region,
            subnet_id=subnet_id,
        )
    except Exception:
        LOG.debug(
            "elbv2: SG membership sync failed for %s",
            lb.get("LoadBalancerArn"),
            exc_info=True,
        )


def _handle_create_load_balancer(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    region = context.region or "us-east-1"
    router = get_router()
    for lb in result.get("LoadBalancers", []) or []:
        name = lb.get("LoadBalancerName") or "lb"
        dns = _lb_dns_name(name, region)
        lb["DNSName"] = dns
        account_id = context.account_id or "000000000000"
        vpc_networks = _vpc_networks_from_lb(lb, account_id, region)
        router.register_lb(
            arn=lb.get("LoadBalancerArn", ""),
            name=name,
            dns_name=dns,
            scheme=lb.get("Scheme", "internet-facing"),
            lb_type=lb.get("Type", "application"),
            vpc_networks=vpc_networks,
        )
        _sync_lb_sg_membership(lb, account_id, region, vpc_networks)
        LOG.info("ELBv2 LB created: %s (%s)", name, dns)
    return result


def _handle_set_security_groups(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    lb_arn = str(request.get("LoadBalancerArn") or "")
    if not lb_arn:
        return result
    account_id = context.account_id or "000000000000"
    region = context.region or "us-east-1"
    meta = get_router().load_balancers.get(lb_arn) or {}
    vpc_networks = [str(n) for n in (meta.get("vpc_networks") or []) if n]
    try:
        from localemu.services.ec2.docker import sg_enforcement

        sg_enforcement.sync_load_balancer_membership(
            lb_arn=lb_arn,
            sg_ids=[str(sg) for sg in (request.get("SecurityGroups") or []) if sg],
            vpc_networks=vpc_networks,
            account_id=account_id,
            region=region,
        )
    except Exception:
        LOG.debug("elbv2: SetSecurityGroups membership failed for %s", lb_arn, exc_info=True)
    return result


def _handle_describe_load_balancers(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    region = context.region or "us-east-1"
    for lb in result.get("LoadBalancers", []) or []:
        name = lb.get("LoadBalancerName")
        if name:
            lb["DNSName"] = _lb_dns_name(name, region)
    return result


def _handle_create_target_group(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    router = get_router()
    for tg in result.get("TargetGroups", []) or []:
        arn = tg.get("TargetGroupArn", "")
        if not arn:
            continue
        hc_port = tg.get("HealthCheckPort")
        try:
            hc_port_int = int(hc_port) if hc_port and str(hc_port).isdigit() else None
        except (ValueError, TypeError):
            hc_port_int = None
        router.register_target_group(TargetGroup(
            arn=arn,
            name=tg.get("TargetGroupName", ""),
            protocol=tg.get("Protocol", "HTTP"),
            port=int(tg.get("Port") or 80),
            health_check_port=hc_port_int,
        ))
    return result


def _handle_register_targets(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    tg_arn = request.get("TargetGroupArn")
    targets = request.get("Targets") or []
    if tg_arn and targets:
        get_router().add_targets(tg_arn, targets)
    return result


def _handle_deregister_targets(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    tg_arn = request.get("TargetGroupArn")
    targets = request.get("Targets") or []
    if tg_arn and targets:
        get_router().remove_targets(tg_arn, targets)
    return result


def _certificate_arn_from_entry(entry) -> str:
    if isinstance(entry, str):
        return entry
    if isinstance(entry, dict):
        return str(entry.get("CertificateArn") or "")
    return ""


def _first_certificate_arn(*sources) -> str:
    for source in sources:
        for entry in source or []:
            arn = _certificate_arn_from_entry(entry)
            if arn:
                return arn
    return ""


def _listener_certificate_arn(listener: dict, request: ServiceRequest) -> str:
    """First CertificateArn from the moto listener or the create request."""
    return _first_certificate_arn(
        listener.get("Certificates"),
        request.get("Certificates"),
    )


def _sync_listener_certificates(
    context: RequestContext, listener_arn: str, certificates: list,
) -> str:
    """Write certificate ARNs onto the moto listener and return the default.

    Moto's ModifyListener only rewrites certificates for HTTPS. TLS NLB
    listeners need the same update so DescribeListenerCertificates and the
    live reload agree (#594).
    """
    arns = [
        arn for arn in (_certificate_arn_from_entry(entry) for entry in certificates)
        if arn
    ]
    if not listener_arn or not arns:
        return ""
    try:
        import moto.backends as moto_backends

        account_id = context.account_id or "000000000000"
        region = context.region or "us-east-1"
        backend = moto_backends.get_backend("elbv2")[account_id][region]
        listeners = backend.describe_listeners(
            load_balancer_arn=None, listener_arns=[listener_arn],
        )
        if not listeners:
            return arns[0]
        listener = listeners[0]
        if (listener.protocol or "").upper() in {"HTTPS", "TLS"}:
            listener.certificate = arns[0]
            listener.certificates = list(arns)
    except Exception:
        LOG.debug(
            "elbv2: could not sync certificates for %s", listener_arn, exc_info=True,
        )
    return arns[0]


def _moto_default_certificate_arn(
    context: RequestContext, listener_arn: str,
) -> str:
    """Default (first) certificate ARN on the moto listener, or empty."""
    if not listener_arn:
        return ""
    try:
        import moto.backends as moto_backends

        account_id = context.account_id or "000000000000"
        region = context.region or "us-east-1"
        backend = moto_backends.get_backend("elbv2")[account_id][region]
        listeners = backend.describe_listeners(
            load_balancer_arn=None, listener_arns=[listener_arn],
        )
        if not listeners:
            return ""
        listener = listeners[0]
        # Prefer certificates[0] (DescribeListenerCertificates default). Moto
        # RemoveListenerCertificates drops list entries but leaves
        # listener.certificate stale (#628).
        if listener.certificates:
            return str(listener.certificates[0])
        if listener.certificate:
            return str(listener.certificate)
    except Exception:
        LOG.debug(
            "elbv2: could not read default certificate for %s",
            listener_arn, exc_info=True,
        )
    return ""


def _reconcile_listener_default_certificate(
    context: RequestContext, listener_arn: str,
) -> str:
    """Align listener.certificate with certificates[0] (or clear). Return default ARN."""
    if not listener_arn:
        return ""
    try:
        import moto.backends as moto_backends

        account_id = context.account_id or "000000000000"
        region = context.region or "us-east-1"
        backend = moto_backends.get_backend("elbv2")[account_id][region]
        listeners = backend.describe_listeners(
            load_balancer_arn=None, listener_arns=[listener_arn],
        )
        if not listeners:
            return ""
        listener = listeners[0]
        if (listener.protocol or "").upper() not in {"HTTPS", "TLS"}:
            return _moto_default_certificate_arn(context, listener_arn)
        certs = [str(c) for c in (listener.certificates or []) if c]
        listener.certificates = certs
        if certs:
            listener.certificate = certs[0]
            return certs[0]
        listener.certificate = None
        return ""
    except Exception:
        LOG.debug(
            "elbv2: could not reconcile default certificate for %s",
            listener_arn, exc_info=True,
        )
        return ""


def _handle_create_listener(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    router = get_router()
    for listener in result.get("Listeners", []) or []:
        protocol = listener.get("Protocol", "HTTP")
        lb_arn = listener.get("LoadBalancerArn", "")
        listener_arn = listener.get("ListenerArn", "")
        proto = (protocol or "").upper()
        if proto not in ("HTTP", "HTTPS", "TCP", "TLS"):
            LOG.info("ELBv2 listener %s protocol %s is not forwarded", listener_arn, protocol)
            continue
        requested_port = int(listener.get("Port") or 80)

        default_actions = [
            _action_to_dict(a) for a in (listener.get("DefaultActions") or [])
        ]
        target_group_arn = _forward_tg_arn(default_actions)

        # NLB TCP/TLS always needs a forward target. ALB HTTP/HTTPS must still
        # bind when the default is fixed-response/redirect (#767).
        if proto in ("TCP", "TLS") and not target_group_arn:
            LOG.debug(
                "Listener %s has no forward action; skipping L4 proxy",
                listener_arn,
            )
            continue

        meta = router.load_balancers.get(lb_arn) or {}
        actual_port = router.start_listener(
            lb_arn=lb_arn,
            listener_arn=listener_arn,
            protocol=protocol,
            requested_port=requested_port,
            target_group_arn=target_group_arn,
            scheme=str(meta.get("scheme") or "internet-facing"),
            vpc_networks=list(meta.get("vpc_networks") or []),
            certificate_arn=_listener_certificate_arn(listener, request) or None,
            default_actions=default_actions,
        )
        # Surface the real bound port via a non-AWS field so clients that care
        # (tests, dashboard) can discover it; advertised Port stays as requested.
        if actual_port:
            listener["LocalEmuBoundPort"] = actual_port
    return result


def _handle_modify_listener(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    listener_arn = str(request.get("ListenerArn") or "")
    before = (
        _moto_default_certificate_arn(context, listener_arn) if listener_arn else ""
    )
    result = call_moto(context)
    certificates = request.get("Certificates") or []
    if listener_arn and certificates:
        _sync_listener_certificates(context, listener_arn, certificates)
        for listener in result.get("Listeners", []) or []:
            if listener.get("ListenerArn") == listener_arn:
                listener["Certificates"] = [
                    {"CertificateArn": _certificate_arn_from_entry(entry)}
                    for entry in certificates
                    if _certificate_arn_from_entry(entry)
                ]
    if listener_arn:
        after = _moto_default_certificate_arn(context, listener_arn)
        if after != before:
            # Empty after → LocalEmu default PEM (clear-default, #628).
            get_router().reload_listener_certificate(listener_arn, after or None)
        # DefaultActions change without rebinding (#767); also covers L4
        # forward retarget used by ECS/CodeDeploy smokes.
        if request.get("DefaultActions") is not None:
            actions = [
                _action_to_dict(a) for a in (request.get("DefaultActions") or [])
            ]
            # Prefer the moto-normalized shape from the response when present.
            for listener in result.get("Listeners", []) or []:
                if listener.get("ListenerArn") == listener_arn:
                    actions = [
                        _action_to_dict(a)
                        for a in (listener.get("DefaultActions") or actions)
                    ]
                    break
            get_router().set_listener_default_actions(listener_arn, actions)
    return result


def _handle_add_listener_certificates(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    listener_arn = str(request.get("ListenerArn") or "")
    certificates = request.get("Certificates") or []
    # AWS Add only attaches (SNI); it must not flip the default. Reload only
    # when the default actually changes — e.g. first attach on a cert-less
    # listener. Never reload to the *added* request ARN (#594).
    before = (
        _moto_default_certificate_arn(context, listener_arn) if listener_arn else ""
    )
    result = call_moto(context)
    if listener_arn and certificates:
        after = _moto_default_certificate_arn(context, listener_arn)
        if after and after != before:
            get_router().reload_listener_certificate(listener_arn, after)
    return result


def _handle_remove_listener_certificates(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    listener_arn = str(request.get("ListenerArn") or "")
    # Reload only when the default ARN changes. Secondary (SNI) Remove must
    # not flip the handshake; clearing the last/default cert reloads the
    # LocalEmu default PEM (#628).
    before = (
        _moto_default_certificate_arn(context, listener_arn) if listener_arn else ""
    )
    result = call_moto(context)
    if listener_arn:
        after = _reconcile_listener_default_certificate(context, listener_arn)
        if after != before:
            get_router().reload_listener_certificate(listener_arn, after or None)
    return result


def _handle_delete_load_balancer(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    lb_arn = request.get("LoadBalancerArn") or ""
    router = get_router()
    to_stop = router.listener_arns_for(lb_arn) if lb_arn else []
    result = call_moto(context)
    for listener_arn in to_stop:
        router.stop_listener(listener_arn)
    if lb_arn:
        try:
            from localemu.services.ec2.docker import sg_enforcement

            sg_enforcement.release_load_balancer(lb_arn)
        except Exception:
            LOG.debug("elbv2: SG membership release failed for %s", lb_arn, exc_info=True)
        router.forget_lb(lb_arn)
    return result


def _handle_delete_listener(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    listener_arn = request.get("ListenerArn") or ""
    result = call_moto(context)
    if listener_arn:
        get_router().stop_listener(listener_arn)
    return result


def _moto_rule_transforms(rule_arn: str) -> list:
    """Read Transforms stored on the moto FakeListenerRule (#766)."""
    if not rule_arn:
        return []
    try:
        import moto.backends as moto_backends

        backend = moto_backends.get_backend("elbv2")
    except Exception:
        return []
    for accounts in (backend.values() if isinstance(backend, dict) else []):
        regions = accounts.values() if isinstance(accounts, dict) else []
        for region_backend in regions:
            try:
                rules = region_backend.describe_rules(
                    listener_arn=None, rule_arns=[rule_arn],
                )
            except Exception:
                continue
            if not rules:
                continue
            return list(getattr(rules[0], "transforms", None) or [])
    return []


def _sync_rule_transforms(rule: dict, *, preferred: list | None = None) -> list:
    """Ensure ``rule['Transforms']`` matches moto (omit when empty)."""
    rule_arn = rule.get("RuleArn") or ""
    if preferred is not None:
        transforms = list(preferred)
    elif "Transforms" in rule:
        transforms = list(rule.get("Transforms") or [])
    else:
        transforms = _moto_rule_transforms(rule_arn)
    if transforms:
        rule["Transforms"] = transforms
    else:
        rule.pop("Transforms", None)
    return transforms


def _record_rule(rule: dict, *, transforms: list | None = None) -> None:
    """Mirror a moto-returned Rule into the proxy router so request
    routing actually honours its conditions/actions/transforms."""
    rule_arn = rule.get("RuleArn") or ""
    if not rule_arn:
        return
    # moto returns ListenerArn on the rule object since elbv2 v3; older
    # versions omit it and the caller had to know it. Fall back to a scan
    # over our own listener map keyed by load-balancer ownership.
    router_inst = get_router()
    listener_arn = rule.get("ListenerArn", "")
    if not listener_arn:
        # ModifyRule responses omit ListenerArn — reuse the prior mapping.
        prior = router_inst._rules_by_arn.get(rule_arn)
        if prior is not None:
            listener_arn = prior.listener_arn
    if not listener_arn:
        # Worst case: pick the listener whose default TG matches one of
        # the rule's forward actions; if that fails too, drop silently.
        for la, listener in router_inst.listeners.items():
            if any(
                (a.get("TargetGroupArn") or "") == listener.target_group_arn
                for a in (rule.get("Actions") or [])
            ):
                listener_arn = la
                break
    if not listener_arn:
        LOG.debug("CreateRule: no listener arn resolvable for %s; not recording", rule_arn)
        return
    synced = _sync_rule_transforms(rule, preferred=transforms)
    get_router().register_rule(
        rule_arn=rule_arn,
        listener_arn=listener_arn,
        priority=str(rule.get("Priority") or "default"),
        conditions=rule.get("Conditions") or [],
        actions=rule.get("Actions") or [],
        transforms=synced,
    )


def _handle_create_rule(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    # moto returns the rule with its ARN populated.
    listener_arn = request.get("ListenerArn") or ""
    req_transforms = request.get("Transforms")
    for rule in result.get("Rules", []) or []:
        if listener_arn and not rule.get("ListenerArn"):
            rule["ListenerArn"] = listener_arn
        preferred = list(req_transforms) if req_transforms is not None else None
        _record_rule(rule, transforms=preferred)
    return result


def _handle_modify_rule(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    # ResetTransforms / Transforms updates live on the moto rule object;
    # re-read so the router drops cleared transforms (#766).
    for rule in result.get("Rules", []) or []:
        transforms = _moto_rule_transforms(rule.get("RuleArn") or "")
        _record_rule(rule, transforms=transforms)
    return result


def _handle_describe_rules(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    for rule in result.get("Rules", []) or []:
        _sync_rule_transforms(rule)
    return result


def _handle_delete_rule(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    rule_arn = request.get("RuleArn") or ""
    result = call_moto(context)
    if rule_arn:
        get_router().remove_rule(rule_arn)
    return result


def _handle_set_rule_priorities(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    result = call_moto(context)
    mapping = {
        item.get("RuleArn"): str(item.get("Priority"))
        for item in (request.get("RulePriorities") or [])
        if item.get("RuleArn") is not None
    }
    if mapping:
        get_router().set_rule_priorities(mapping)
    return result


def _handle_describe_target_health(
    context: RequestContext, request: ServiceRequest
) -> ServiceResponse:
    tg_arn = request.get("TargetGroupArn")
    if not tg_arn:
        return call_moto(context)

    router = get_router()
    if tg_arn not in router.target_groups:
        # Unknown to our router -> let Moto answer (state-only).
        return call_moto(context)

    descriptions = router.describe_target_health(tg_arn)

    # Allow filtering by requested Targets list, like the real API does.
    wanted = request.get("Targets") or []
    if wanted:
        wanted_keys = {(t.get("Id"), int(t.get("Port") or 0)) for t in wanted}
        descriptions = [
            d for d in descriptions
            if (d["Target"]["Id"], int(d["Target"]["Port"])) in wanted_keys
               or (d["Target"]["Id"], 0) in wanted_keys
        ]

    return {"TargetHealthDescriptions": descriptions}


_INTERCEPTED_OPS = {
    "CreateLoadBalancer": _handle_create_load_balancer,
    "DeleteLoadBalancer": _handle_delete_load_balancer,
    "SetSecurityGroups": _handle_set_security_groups,
    "DescribeLoadBalancers": _handle_describe_load_balancers,
    "CreateTargetGroup": _handle_create_target_group,
    "RegisterTargets": _handle_register_targets,
    "DeregisterTargets": _handle_deregister_targets,
    "CreateListener": _handle_create_listener,
    "ModifyListener": _handle_modify_listener,
    "AddListenerCertificates": _handle_add_listener_certificates,
    "RemoveListenerCertificates": _handle_remove_listener_certificates,
    "DeleteListener": _handle_delete_listener,
    "DescribeTargetHealth": _handle_describe_target_health,
    "CreateRule": _handle_create_rule,
    "ModifyRule": _handle_modify_rule,
    "DescribeRules": _handle_describe_rules,
    "DeleteRule": _handle_delete_rule,
    "SetRulePriorities": _handle_set_rule_priorities,
}


def Elbv2Dispatcher(service_model) -> DispatchTable:
    table = {}
    for op in service_model.operation_names:
        table[op] = _INTERCEPTED_OPS.get(op, _proxy_moto)
    return table


def _action_to_dict(action) -> dict:
    """Normalize a moto FakeAction (or dict) into the shape register_rule expects."""
    if isinstance(action, dict):
        return dict(action)
    data = getattr(action, "data", None)
    if isinstance(data, dict):
        return dict(data)
    out: dict = {}
    for key in (
        "Type",
        "TargetGroupArn",
        "ForwardConfig",
        "RedirectConfig",
        "FixedResponseConfig",
        "AuthenticateOidcConfig",
        "AuthenticateCognitoConfig",
    ):
        val = getattr(action, key, None)
        if val is not None:
            out[key] = val
    return out


def _forward_tg_arn(actions) -> str:
    for action in actions or []:
        data = _action_to_dict(action)
        if (data.get("Type") or "").lower() != "forward":
            continue
        tg = data.get("TargetGroupArn") or ""
        if not tg:
            fw = data.get("ForwardConfig") or {}
            tgs = fw.get("TargetGroups") or []
            if tgs:
                tg = tgs[0].get("TargetGroupArn") or ""
        if tg:
            return str(tg)
    return ""


def _vpc_networks_from_fake_lb(lb, account_id: str, region: str) -> list[str]:
    """Docker VPC network names for a restored FakeLoadBalancer."""
    vpc_id = getattr(lb, "vpc_id", "") or ""
    if hasattr(vpc_id, "id"):
        vpc_id = vpc_id.id
    vpc_id = str(vpc_id or "")
    if vpc_id:
        return [f"localemu-vpc-{vpc_id}"]
    nets: list[str] = []
    for subnet in getattr(lb, "subnets", None) or []:
        subnet_id = getattr(subnet, "id", None) or str(subnet or "")
        if not subnet_id:
            continue
        resolved = _subnet_vpc_id(str(subnet_id), account_id, region)
        if not resolved:
            continue
        name = f"localemu-vpc-{resolved}"
        if name not in nets:
            nets.append(name)
    return nets


def _listener_certificate_from_moto(listener) -> str | None:
    certs = getattr(listener, "certificates", None) or []
    for entry in certs:
        arn = _certificate_arn_from_entry(entry)
        if arn:
            return arn
    cert = getattr(listener, "certificate", None)
    arn = _certificate_arn_from_entry(cert) if cert else ""
    return arn or None


def _restore_backend(router, backend, account_id: str, region: str) -> tuple[int, int, int, int]:
    """Rebuild router state for one account/region moto backend.

    Returns (lbs, target_groups, listeners, rules) counts.
    """
    lbs = getattr(backend, "load_balancers", {}) or {}
    tgs = getattr(backend, "target_groups", {}) or {}

    for lb in lbs.values():
        name = getattr(lb, "name", "") or "lb"
        arn = getattr(lb, "arn", "") or ""
        if not arn:
            continue
        router.register_lb(
            arn=arn,
            name=name,
            dns_name=_lb_dns_name(name, region),
            scheme=getattr(lb, "scheme", None) or "internet-facing",
            lb_type=getattr(lb, "type", None) or "application",
            vpc_networks=_vpc_networks_from_fake_lb(lb, account_id, region),
        )

    for tg in tgs.values():
        arn = getattr(tg, "arn", "") or ""
        if not arn:
            continue
        hc_port = getattr(tg, "health_check_port", None)
        try:
            hc_port_int = int(hc_port) if hc_port and str(hc_port).isdigit() else None
        except (ValueError, TypeError):
            hc_port_int = None
        port_raw = getattr(tg, "port", None)
        try:
            port_int = int(port_raw) if port_raw is not None else 80
        except (ValueError, TypeError):
            port_int = 80
        router.register_target_group(TargetGroup(
            arn=arn,
            name=getattr(tg, "name", "") or "",
            protocol=getattr(tg, "protocol", None) or "HTTP",
            port=port_int,
            health_check_port=hc_port_int,
        ))
        targets = []
        for entry in (getattr(tg, "targets", {}) or {}).values():
            if not isinstance(entry, dict):
                continue
            tid = entry.get("Id")
            if not tid:
                continue
            target: dict = {"Id": tid}
            if entry.get("Port") is not None:
                target["Port"] = entry.get("Port")
            targets.append(target)
        if targets:
            router.add_targets(arn, targets)

    listeners_n = 0
    rules_n = 0
    for lb in lbs.values():
        lb_arn = getattr(lb, "arn", "") or ""
        meta = router.load_balancers.get(lb_arn) or {}
        for listener in (getattr(lb, "listeners", {}) or {}).values():
            protocol = (getattr(listener, "protocol", None) or "HTTP")
            listener_arn = getattr(listener, "arn", "") or ""
            if not listener_arn:
                continue
            if str(protocol).upper() not in ("HTTP", "HTTPS", "TCP", "TLS"):
                continue
            default_actions = [
                _action_to_dict(a)
                for a in (getattr(listener, "default_actions", None) or [])
            ]
            target_group_arn = _forward_tg_arn(default_actions)
            proto_u = str(protocol).upper()
            # NLB still needs a forward TG; ALB binds for fixed-response/
            # redirect defaults too (#767).
            if proto_u in ("TCP", "TLS") and not target_group_arn:
                LOG.debug(
                    "ELBv2 restore: L4 listener %s has no forward action; skipping",
                    listener_arn,
                )
                continue
            try:
                requested_port = int(getattr(listener, "port", None) or 80)
            except (ValueError, TypeError):
                requested_port = 80
            router.start_listener(
                lb_arn=lb_arn,
                listener_arn=listener_arn,
                protocol=str(protocol),
                requested_port=requested_port,
                target_group_arn=target_group_arn,
                scheme=str(meta.get("scheme") or "internet-facing"),
                vpc_networks=list(meta.get("vpc_networks") or []),
                certificate_arn=_listener_certificate_from_moto(listener),
                default_actions=default_actions,
            )
            listeners_n += 1

            non_default = getattr(listener, "_non_default_rules", None) or {}
            for rule in non_default.values():
                rule_arn = getattr(rule, "arn", "") or ""
                if not rule_arn:
                    continue
                actions = [
                    _action_to_dict(a) for a in (getattr(rule, "actions", None) or [])
                ]
                router.register_rule(
                    rule_arn=rule_arn,
                    listener_arn=listener_arn,
                    priority=str(getattr(rule, "priority", "") or "1"),
                    conditions=list(getattr(rule, "conditions", None) or []),
                    actions=actions,
                    transforms=list(getattr(rule, "transforms", None) or []),
                )
                rules_n += 1

    return len(lbs), len(tgs), listeners_n, rules_n


def _elbv2_on_after_state_load() -> None:
    """Rebuild listener sockets / rules / targets from restored moto state (#770)."""
    try:
        import moto.backends as moto_backends

        bd = moto_backends.get_backend("elbv2")
    except Exception:
        LOG.debug("ELBv2 restore: no elbv2 backend", exc_info=True)
        return

    router = get_router()
    total_lbs = total_tgs = total_listeners = total_rules = 0
    for account_id, regions in list(bd.items()):
        if not isinstance(regions, dict):
            continue
        for region, backend in list(regions.items()):
            try:
                lbs, tgs, listeners, rules = _restore_backend(
                    router, backend, str(account_id), str(region),
                )
            except Exception:
                LOG.warning(
                    "ELBv2 restore failed for %s/%s",
                    account_id, region, exc_info=True,
                )
                continue
            total_lbs += lbs
            total_tgs += tgs
            total_listeners += listeners
            total_rules += rules

    if total_lbs or total_tgs or total_listeners or total_rules:
        LOG.info(
            "ELBv2 restore: %d LB(s), %d TG(s), %d listener(s), %d rule(s)",
            total_lbs, total_tgs, total_listeners, total_rules,
        )


class Elbv2StateLifecycleHook(ServiceLifecycleHook):
    def on_after_state_load(self) -> None:
        _elbv2_on_after_state_load()


_lifecycle_hook = Elbv2StateLifecycleHook()


def create_elbv2_service() -> Service:
    from localemu.aws.spec import load_service

    service_model = load_service("elbv2")
    dispatch_table = Elbv2Dispatcher(service_model)
    skeleton = Skeleton(service_model, dispatch_table)
    return Service(
        name="elbv2", skeleton=skeleton, lifecycle_hook=_lifecycle_hook,
    )
