"""Narrow WAFv2 rule evaluation on associated API Gateway REST stages (#326).

Runs early in execute-api ``preprocess_request`` (before throttle / authorizer).
Supports ``ByteMatchStatement`` (+ ``And`` / ``Or`` / ``Not`` of those) with
``NONE`` / ``LOWERCASE`` transforms. Rate-based and managed rule groups are
skipped (documented N/A). Block → ``WafFilteredError`` (403).
"""

from __future__ import annotations

import base64
import logging
import re
from typing import Any

LOG = logging.getLogger("localemu.awsbox.wafv2_rule_eval")

_SUPPORTED_TRANSFORMS = frozenset({"NONE", "LOWERCASE"})
_BYTE_CONSTRAINTS = frozenset(
    {"CONTAINS", "EXACTLY", "STARTS_WITH", "ENDS_WITH", "CONTAINS_WORD"}
)


def _decode_search_string(raw: Any) -> str:
    if raw is None:
        return ""
    if isinstance(raw, (bytes, bytearray)):
        return bytes(raw).decode("utf-8", "replace")
    text = str(raw)
    try:
        decoded = base64.b64decode(text, validate=True)
    except Exception:
        return text
    try:
        as_text = decoded.decode("utf-8")
    except UnicodeDecodeError:
        return text
    if as_text and all(c.isprintable() or c in "\r\n\t" for c in as_text):
        return as_text
    return text


def _apply_transforms(value: str, transforms: list[dict[str, Any]] | None) -> str:
    ordered = sorted(transforms or [], key=lambda t: int(t.get("Priority") or 0))
    out = value
    for step in ordered:
        kind = str(step.get("Type") or "NONE").upper()
        if kind == "LOWERCASE":
            out = out.lower()
        elif kind not in _SUPPORTED_TRANSFORMS:
            # Unknown transform → leave value unchanged for this step
            continue
    return out


def _header_value(headers: Any, name: str) -> str:
    if headers is None:
        return ""
    getter = getattr(headers, "get", None)
    if callable(getter):
        value = getter(name)
        if value is not None:
            return str(value)
        value = getter(name.lower())
        if value is not None:
            return str(value)
    if isinstance(headers, dict):
        lower = name.lower()
        for key, value in headers.items():
            if str(key).lower() == lower and value is not None:
                return str(value)
    return ""


def _field_value(request: dict[str, Any], field_to_match: dict[str, Any]) -> str | None:
    if not field_to_match:
        return None
    if "UriPath" in field_to_match:
        return str(request.get("path") or request.get("raw_path") or "")
    if "QueryString" in field_to_match:
        params = request.get("query_string_parameters") or {}
        if isinstance(params, dict):
            return "&".join(f"{k}={v}" for k, v in params.items())
        return ""
    if "Method" in field_to_match:
        method = request.get("http_method")
        return str(method) if method is not None else ""
    if "Body" in field_to_match:
        body = request.get("body") or b""
        if isinstance(body, bytes):
            return body.decode("utf-8", "replace")
        return str(body)
    single = field_to_match.get("SingleHeader")
    if isinstance(single, dict):
        return _header_value(request.get("headers"), str(single.get("Name") or ""))
    # Unsupported FieldToMatch → no match
    return None


def _positional_match(haystack: str, needle: str, constraint: str) -> bool:
    kind = constraint.upper()
    if kind == "CONTAINS":
        return needle in haystack
    if kind == "EXACTLY":
        return haystack == needle
    if kind == "STARTS_WITH":
        return haystack.startswith(needle)
    if kind == "ENDS_WITH":
        return haystack.endswith(needle)
    if kind == "CONTAINS_WORD":
        return re.search(rf"(?<!\w){re.escape(needle)}(?!\w)", haystack) is not None
    return False


def eval_byte_match(request: dict[str, Any], statement: dict[str, Any]) -> bool:
    search = _decode_search_string(statement.get("SearchString"))
    field = statement.get("FieldToMatch") or {}
    value = _field_value(request, field)
    if value is None:
        return False
    transforms = statement.get("TextTransformations")
    value = _apply_transforms(value, transforms)
    search = _apply_transforms(search, transforms)
    constraint = str(statement.get("PositionalConstraint") or "EXACTLY")
    if constraint.upper() not in _BYTE_CONSTRAINTS:
        return False
    return _positional_match(value, search, constraint)


def eval_statement(request: dict[str, Any], statement: dict[str, Any] | None) -> bool | None:
    """Return True/False for supported statements, None to skip (unsupported)."""
    if not statement:
        return None
    if "ByteMatchStatement" in statement:
        return eval_byte_match(request, statement["ByteMatchStatement"] or {})
    if "AndStatement" in statement:
        parts = (statement["AndStatement"] or {}).get("Statements") or []
        results = [eval_statement(request, part) for part in parts]
        if any(r is None for r in results):
            return None
        return all(bool(r) for r in results)
    if "OrStatement" in statement:
        parts = (statement["OrStatement"] or {}).get("Statements") or []
        results = [eval_statement(request, part) for part in parts]
        supported = [r for r in results if r is not None]
        if not supported:
            return None
        return any(supported)
    if "NotStatement" in statement:
        inner = (statement["NotStatement"] or {}).get("Statement")
        result = eval_statement(request, inner)
        if result is None:
            return None
        return not result
    # RateBased / ManagedRuleGroup / GeoMatch / IPSet / …
    return None


def _action_name(action: dict[str, Any] | None) -> str | None:
    if not action or not isinstance(action, dict):
        return None
    for key in action:
        return str(key)
    return None


def evaluate_web_acl(web_acl: Any, request: dict[str, Any]) -> str:
    """Return ``Block``, ``Allow``, or ``Count`` terminal decision for the request."""
    rules = list(getattr(web_acl, "rules", None) or [])
    rules.sort(key=lambda r: int(getattr(r, "priority", 0) or 0))
    for rule in rules:
        statement = getattr(rule, "statement", None) or {}
        matched = eval_statement(request, statement)
        if matched is None or not matched:
            continue
        action = _action_name(getattr(rule, "action", None))
        if action is None:
            # Managed-style OverrideAction rules: Count-like (no block) when matched
            override = _action_name(getattr(rule, "override_action", None))
            if override and override.lower() == "count":
                continue
            continue
        if action.lower() == "block":
            return "Block"
        if action.lower() == "allow":
            return "Allow"
        # Count / Captcha / Challenge → continue
    default = _action_name(getattr(web_acl, "default_action", None)) or "Allow"
    if default.lower() == "block":
        return "Block"
    return "Allow"


class Wafv2RuleEvalHandler:
    """Execute-api preprocess handler: associated WebACL ByteMatch → 403."""

    def __call__(self, chain, context, response) -> None:
        del chain, response
        api_id = getattr(context, "api_id", None)
        stage = getattr(context, "stage", None)
        region = getattr(context, "region", None)
        account = getattr(context, "account_id", None)
        if not api_id or not stage or not region or not account:
            return

        from moto.wafv2.models import wafv2_backends

        from localemu.services.apigateway.next_gen.execute_api.gateway_response import (
            WafFilteredError,
        )

        stage_arn = f"arn:aws:apigateway:{region}::/restapis/{api_id}/stages/{stage}"
        try:
            backend = wafv2_backends[account][region]
            web_acl = backend.get_web_acl_for_resource(stage_arn)
        except Exception:
            LOG.debug("wafv2 lookup failed for %s", stage_arn, exc_info=True)
            return
        if not web_acl:
            return

        request = getattr(context, "invocation_request", None) or {}
        decision = evaluate_web_acl(web_acl, request)
        if decision == "Block":
            LOG.info("WAFv2 blocked %s %s", stage_arn, getattr(web_acl, "name", ""))
            raise WafFilteredError("Forbidden")


def _install() -> None:
    from localemu.services.apigateway.next_gen.execute_api import handlers as apigw_handlers

    preprocess = apigw_handlers.preprocess_request
    if getattr(preprocess, "_awsbox_wafv2_rule_eval", False):
        return
    # Edge WAF runs before throttle / authorizer.
    preprocess.handlers.insert(0, Wafv2RuleEvalHandler())
    preprocess._awsbox_wafv2_rule_eval = True
    LOG.info("awsbox wafv2 narrow ByteMatch rule eval on API GW stages applied")


_install()
