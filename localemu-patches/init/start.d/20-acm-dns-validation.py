"""ACM DNS validation: DomainValidationOptions + optional Route 53 upsert (#339).

Moto already returns static DomainValidationOptions and flips PENDING_VALIDATION
→ ISSUED after ``MOTO_ACM_VALIDATION_WAIT`` (default 60s). This patch:

1. Stores stable per-domain CNAME name/value on each AMAZON_ISSUED cert.
2. When RequestCertificate includes tag ``stackwrangler:acm-hosted-zone-id``
   (or ``awsbox:acm-hosted-zone-id``), UPSERTs those CNAMEs into that hosted
   zone (private or public) and marks the cert ISSUED.
3. On describe/get ``check()``, if the validation CNAME is already present in
   any hosted zone for the account, flip to ISSUED (DNS-present path).
"""

from __future__ import annotations

import functools
import hashlib
import logging
import os
from typing import Any

LOG = logging.getLogger("localemu.awsbox.acm_dns_validation")

_TAG_KEYS = (
    "stackwrangler:acm-hosted-zone-id",
    "awsbox:acm-hosted-zone-id",
)
_AUTO_ENV = ("STACKWRANGLER_ACM_DNS_AUTO", "AWSBOX_ACM_DNS_AUTO")


def _truthy(raw: str | None) -> bool:
    return (raw or "").strip().lower() in ("1", "true", "yes", "on")


def _auto_dns_enabled() -> bool:
    return any(_truthy(os.environ.get(k)) for k in _AUTO_ENV)


def _zone_token(zone_id: str) -> str:
    return zone_id.rstrip("/").split("/")[-1]


def _norm_name(name: str) -> str:
    return name.strip(".").lower()


def _cname_pair(seed: str, domain: str) -> dict[str, str]:
    """AWS-shaped validation CNAME name + value from a stable seed."""
    digest = hashlib.md5(f"{seed}:{domain}".encode(), usedforsecurity=False).hexdigest()
    host = domain[2:] if domain.startswith("*.") else domain
    name = f"_{digest}.{host}."
    value = f"_{digest[:32]}.{digest[16:26]}.acm-validations.aws."
    return {"Name": name, "Type": "CNAME", "Value": value}


def _ensure_validation_records(cert) -> dict[str, dict[str, str]]:
    stored = getattr(cert, "_awsbox_dns_validation", None)
    if isinstance(stored, dict) and stored:
        return stored
    domain_names = set(list(getattr(cert, "sans", None) or []))
    cn = getattr(cert, "common_name", None) or ""
    if cn:
        domain_names.add(cn)
    seed = getattr(cert, "arn", None) or cn or "acm"
    records = {_norm_name(d): _cname_pair(seed, d) for d in domain_names if d}
    cert._awsbox_dns_validation = records
    return records


def _tag_value(tags: Any, keys: tuple[str, ...]) -> str | None:
    if not tags:
        return None
    if isinstance(tags, dict):
        for key in keys:
            val = tags.get(key)
            if val:
                return str(val)
        return None
    if not isinstance(tags, (list, tuple)):
        return None
    for entry in tags:
        if not isinstance(entry, dict):
            continue
        key = entry.get("Key") or entry.get("key")
        if key in keys:
            val = entry.get("Value") or entry.get("value")
            if val:
                return str(val)
    return None


def _route53_backend(account_id: str):
    from moto.route53.models import route53_backends

    return route53_backends[account_id]["global"]


def _account_id_from_arn(arn: str) -> str:
    parts = (arn or "").split(":")
    return parts[4] if len(parts) > 4 else "000000000000"


def _upsert_cnames(account_id: str, zone_id: str, records: dict[str, dict[str, str]]) -> None:
    backend = _route53_backend(account_id)
    token = _zone_token(zone_id)
    zone = backend.get_hosted_zone(token)
    changes = []
    for rr in records.values():
        changes.append(
            {
                "Action": "UPSERT",
                "ResourceRecordSet": {
                    "Name": rr["Name"],
                    "Type": "CNAME",
                    "TTL": 300,
                    "ResourceRecords": [{"Value": rr["Value"]}],
                },
            }
        )
    if changes:
        backend.change_resource_record_sets(zone.id, changes)
        LOG.info(
            "ACM DNS validation: upserted %d CNAME(s) into hosted zone %s",
            len(changes),
            zone.id,
        )


def _zone_has_cname(zone, name: str, value: str) -> bool:
    want_name = _norm_name(name)
    want_value = _norm_name(value)
    for rr in list(getattr(zone, "rrsets", None) or []):
        if str(getattr(rr, "type", "")).upper() != "CNAME":
            continue
        if _norm_name(str(getattr(rr, "name", ""))) != want_name:
            continue
        values = []
        for item in getattr(rr, "records", None) or []:
            if isinstance(item, str):
                values.append(item)
            elif isinstance(item, dict) and item.get("Value"):
                values.append(str(item["Value"]))
        if any(_norm_name(v) == want_value for v in values):
            return True
    return False


def _dns_validated_in_route53(cert) -> bool:
    records = _ensure_validation_records(cert)
    if not records:
        return False
    account_id = _account_id_from_arn(getattr(cert, "arn", "") or "")
    try:
        backend = _route53_backend(account_id)
    except Exception:
        LOG.debug("ACM DNS validation: route53 backend unavailable", exc_info=True)
        return False
    zones = list(backend.zones.values()) if getattr(backend, "zones", None) else []
    for rr in records.values():
        found = False
        for zone in zones:
            try:
                if _zone_has_cname(zone, rr["Name"], rr["Value"]):
                    found = True
                    break
            except Exception:
                LOG.debug("ACM DNS validation: zone scan failed", exc_info=True)
        if not found:
            return False
    return True


def _find_private_zone_for_domain(account_id: str, domain: str):
    backend = _route53_backend(account_id)
    host = _norm_name(domain[2:] if domain.startswith("*.") else domain)
    best = None
    best_len = -1
    for zone in backend.zones.values():
        if not getattr(zone, "private_zone", False):
            continue
        zname = _norm_name(getattr(zone, "name", "") or "")
        if not zname:
            continue
        if host == zname or host.endswith("." + zname):
            if len(zname) > best_len:
                best = zone
                best_len = len(zname)
    return best


def _maybe_write_validation(cert, tags: Any) -> None:
    if getattr(cert, "type", None) != "AMAZON_ISSUED":
        return
    if getattr(cert, "status", None) == "ISSUED":
        return
    records = _ensure_validation_records(cert)
    account_id = _account_id_from_arn(getattr(cert, "arn", "") or "")
    zone_id = _tag_value(tags, _TAG_KEYS)
    if not zone_id and _auto_dns_enabled():
        domain = getattr(cert, "common_name", None) or next(iter(records), None)
        if domain:
            try:
                zone = _find_private_zone_for_domain(account_id, domain)
            except Exception:
                LOG.warning("ACM DNS auto zone lookup failed", exc_info=True)
                zone = None
            if zone is not None:
                zone_id = zone.id
    if not zone_id:
        return
    try:
        _upsert_cnames(account_id, zone_id, records)
        cert.status = "ISSUED"
    except Exception:
        LOG.warning(
            "ACM DNS validation: failed to upsert into zone %s", zone_id, exc_info=True
        )


def _patch() -> None:
    from moto.acm import models as acm_models

    if getattr(acm_models.CertBundle, "_awsbox_dns_validation_patched", False):
        return

    original_describe = acm_models.CertBundle.describe
    original_check = acm_models.CertBundle.check
    original_request = acm_models.AWSCertificateManagerBackend.request_certificate

    @functools.wraps(original_describe)
    def describe(self) -> dict[str, Any]:
        result = original_describe(self)
        if self.type != "AMAZON_ISSUED":
            return result
        records = _ensure_validation_records(self)
        domain_name_status = "SUCCESS" if self.status == "ISSUED" else self.status
        options = []
        for domain, rr in records.items():
            options.append(
                {
                    "DomainName": domain,
                    "ValidationDomain": domain,
                    "ValidationStatus": domain_name_status,
                    "ValidationMethod": "DNS",
                    "ResourceRecord": {
                        "Name": rr["Name"],
                        "Type": rr["Type"],
                        "Value": rr["Value"],
                    },
                }
            )
        result["Certificate"]["DomainValidationOptions"] = options
        return result

    @functools.wraps(original_check)
    def check(self) -> None:
        original_check(self)
        if (
            self.type == "AMAZON_ISSUED"
            and self.status == "PENDING_VALIDATION"
            and _dns_validated_in_route53(self)
        ):
            self.status = "ISSUED"
            LOG.info("ACM DNS validation: %s issued (Route 53 CNAME present)", self.arn)

    @functools.wraps(original_request)
    def request_certificate(
        self,
        domain_name: str,
        idempotency_token: str,
        subject_alt_names: list[str],
        tags: list[dict[str, str]],
        cert_authority_arn: str | None = None,
        cert_options: dict[str, Any] | None = None,
    ) -> str:
        arn = original_request(
            self,
            domain_name,
            idempotency_token,
            subject_alt_names,
            tags,
            cert_authority_arn,
            cert_options,
        )
        try:
            cert = self._certificates[arn]
            _ensure_validation_records(cert)
            _maybe_write_validation(cert, tags)
        except Exception:
            LOG.warning("ACM DNS validation post-request hook failed", exc_info=True)
        return arn

    acm_models.CertBundle.describe = describe
    acm_models.CertBundle.check = check
    acm_models.AWSCertificateManagerBackend.request_certificate = request_certificate
    acm_models.CertBundle._awsbox_dns_validation_patched = True
    LOG.info("awsbox ACM DNS validation automation enabled")
    print("awsbox ACM DNS validation automation enabled", flush=True)


_patch()
