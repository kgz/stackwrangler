"""CFN resource providers for AWS::WAFv2::WebACL and WebACLAssociation (#325).

Control-plane only — moto create/associate/update/delete. Rule evaluation is
not real edge WAF (docs/waf.md).
"""

from __future__ import annotations

from typing import Any, TypedDict

from localemu.services.cloudformation.resource_provider import (
    OperationStatus,
    ProgressEvent,
    ResourceProvider,
    ResourceRequest,
)


class WAFv2WebACLProperties(TypedDict, total=False):
    Name: str | None
    Id: str | None
    Arn: str | None
    Scope: str | None
    Description: str | None
    DefaultAction: dict[str, Any] | None
    VisibilityConfig: dict[str, Any] | None
    Rules: list[dict[str, Any]] | None
    Tags: list[dict[str, str]] | None
    Capacity: int | None
    CustomResponseBodies: dict[str, Any] | None
    CaptchaConfig: dict[str, Any] | None
    ChallengeConfig: dict[str, Any] | None
    TokenDomains: list[str] | None
    AssociationConfig: dict[str, Any] | None


class WAFv2WebACLAssociationProperties(TypedDict, total=False):
    ResourceArn: str | None
    WebACLArn: str | None


_WEB_ACL_SCHEMA: dict[str, Any] = {
    "typeName": "AWS::WAFv2::WebACL",
    "properties": {
        "Name": {"type": "string"},
        "Id": {"type": "string"},
        "Arn": {"type": "string"},
        "Scope": {"type": "string"},
        "Description": {"type": "string"},
        "DefaultAction": {"type": "object"},
        "VisibilityConfig": {"type": "object"},
        "Rules": {"type": "array"},
        "Tags": {"type": "array"},
        "Capacity": {"type": "integer"},
        "CustomResponseBodies": {"type": "object"},
        "CaptchaConfig": {"type": "object"},
        "ChallengeConfig": {"type": "object"},
        "TokenDomains": {"type": "array"},
        "AssociationConfig": {"type": "object"},
    },
    "required": ["DefaultAction", "Scope", "VisibilityConfig"],
    "createOnlyProperties": ["/properties/Name", "/properties/Scope"],
    "readOnlyProperties": [
        "/properties/Arn",
        "/properties/Capacity",
        "/properties/Id",
    ],
    "primaryIdentifier": [
        "/properties/Name",
        "/properties/Id",
        "/properties/Scope",
    ],
}

_ASSOC_SCHEMA: dict[str, Any] = {
    "typeName": "AWS::WAFv2::WebACLAssociation",
    "properties": {
        "ResourceArn": {"type": "string"},
        "WebACLArn": {"type": "string"},
    },
    "required": ["ResourceArn", "WebACLArn"],
    "createOnlyProperties": [
        "/properties/ResourceArn",
        "/properties/WebACLArn",
    ],
    "primaryIdentifier": [
        "/properties/ResourceArn",
        "/properties/WebACLArn",
    ],
}


def _tags_for_boto(tags: list[dict[str, str]] | None) -> list[dict[str, str]]:
    if not tags:
        return []
    out: list[dict[str, str]] = []
    for tag in tags:
        key = tag.get("Key")
        if key is None:
            continue
        out.append({"Key": key, "Value": tag.get("Value") or ""})
    return out


def _model_from_web_acl(web_acl: dict[str, Any], scope: str) -> WAFv2WebACLProperties:
    # moto / boto use ARN; CFN GetAtt uses Arn
    return {
        "Name": web_acl.get("Name"),
        "Id": web_acl.get("Id"),
        "Arn": web_acl.get("ARN") or web_acl.get("Arn"),
        "Scope": scope,
        "Description": web_acl.get("Description"),
        "DefaultAction": web_acl.get("DefaultAction"),
        "VisibilityConfig": web_acl.get("VisibilityConfig"),
        "Rules": web_acl.get("Rules") or [],
        "Capacity": web_acl.get("Capacity"),
        "CustomResponseBodies": web_acl.get("CustomResponseBodies"),
        "CaptchaConfig": web_acl.get("CaptchaConfig"),
        "ChallengeConfig": web_acl.get("ChallengeConfig"),
        "TokenDomains": web_acl.get("TokenDomains"),
        "AssociationConfig": web_acl.get("AssociationConfig"),
    }


class WAFv2WebACLProvider(ResourceProvider[WAFv2WebACLProperties]):
    TYPE = "AWS::WAFv2::WebACL"
    SCHEMA = _WEB_ACL_SCHEMA

    def create(
        self, request: ResourceRequest[WAFv2WebACLProperties]
    ) -> ProgressEvent[WAFv2WebACLProperties]:
        model = request.desired_state
        wafv2 = request.aws_client_factory.wafv2
        scope = model.get("Scope") or "REGIONAL"
        name = model.get("Name")
        if not name:
            import localemu.services.cloudformation.provider_utils as util

            name = util.generate_default_name(
                stack_name=request.stack_name,
                logical_resource_id=request.logical_resource_id,
            )
            model["Name"] = name

        create_kwargs: dict[str, Any] = {
            "Name": name,
            "Scope": scope,
            "DefaultAction": model["DefaultAction"],
            "VisibilityConfig": model["VisibilityConfig"],
        }
        if model.get("Description") is not None:
            create_kwargs["Description"] = model["Description"]
        if model.get("Rules") is not None:
            create_kwargs["Rules"] = model["Rules"]
        tags = _tags_for_boto(model.get("Tags"))
        if tags:
            create_kwargs["Tags"] = tags
        for opt in (
            "CustomResponseBodies",
            "CaptchaConfig",
            "ChallengeConfig",
            "TokenDomains",
            "AssociationConfig",
        ):
            if model.get(opt) is not None:
                create_kwargs[opt] = model[opt]

        summary = wafv2.create_web_acl(**create_kwargs)["Summary"]
        model["Id"] = summary["Id"]
        model["Arn"] = summary["ARN"]
        model["Scope"] = scope
        return ProgressEvent(
            status=OperationStatus.SUCCESS,
            resource_model=model,
            custom_context=request.custom_context,
        )

    def read(
        self, request: ResourceRequest[WAFv2WebACLProperties]
    ) -> ProgressEvent[WAFv2WebACLProperties]:
        model = request.desired_state
        wafv2 = request.aws_client_factory.wafv2
        name = model.get("Name")
        acl_id = model.get("Id")
        scope = model.get("Scope") or "REGIONAL"
        if not name or not acl_id:
            return ProgressEvent(
                status=OperationStatus.FAILED,
                message="WebACL Name and Id are required to read",
                error_code="NotFound",
                resource_model=model,
            )
        try:
            resp = wafv2.get_web_acl(Name=name, Scope=scope, Id=acl_id)
        except Exception as e:  # noqa: BLE001 — CFN provider surface
            return ProgressEvent(
                status=OperationStatus.FAILED,
                message=str(e),
                error_code="NotFound",
                resource_model=model,
            )
        web_acl = resp.get("WebACL") or {}
        merged = _model_from_web_acl(web_acl, scope)
        if model.get("Tags") is not None:
            merged["Tags"] = model["Tags"]
        return ProgressEvent(
            status=OperationStatus.SUCCESS,
            resource_model=merged,
            custom_context=request.custom_context,
        )

    def update(
        self, request: ResourceRequest[WAFv2WebACLProperties]
    ) -> ProgressEvent[WAFv2WebACLProperties]:
        model = request.desired_state
        prev = request.previous_state or {}
        wafv2 = request.aws_client_factory.wafv2
        name = model.get("Name") or prev.get("Name")
        acl_id = model.get("Id") or prev.get("Id")
        scope = model.get("Scope") or prev.get("Scope") or "REGIONAL"
        if not name or not acl_id:
            return ProgressEvent(
                status=OperationStatus.FAILED,
                message="WebACL Name and Id are required to update",
                error_code="NotFound",
                resource_model=model,
            )
        model["Name"] = name
        model["Id"] = acl_id
        model["Scope"] = scope

        lock = wafv2.get_web_acl(Name=name, Scope=scope, Id=acl_id)["LockToken"]
        update_kwargs: dict[str, Any] = {
            "Name": name,
            "Scope": scope,
            "Id": acl_id,
            "LockToken": lock,
            "DefaultAction": model.get("DefaultAction") or prev.get("DefaultAction"),
            "VisibilityConfig": model.get("VisibilityConfig")
            or prev.get("VisibilityConfig"),
        }
        if model.get("Description") is not None:
            update_kwargs["Description"] = model["Description"]
        if model.get("Rules") is not None:
            update_kwargs["Rules"] = model["Rules"]
        for opt in (
            "CustomResponseBodies",
            "CaptchaConfig",
            "ChallengeConfig",
            "TokenDomains",
            "AssociationConfig",
        ):
            if model.get(opt) is not None:
                update_kwargs[opt] = model[opt]

        wafv2.update_web_acl(**update_kwargs)
        model["Arn"] = model.get("Arn") or prev.get("Arn")
        return self.read(request)

    def delete(
        self, request: ResourceRequest[WAFv2WebACLProperties]
    ) -> ProgressEvent[WAFv2WebACLProperties]:
        model = request.desired_state
        wafv2 = request.aws_client_factory.wafv2
        name = model.get("Name")
        acl_id = model.get("Id")
        scope = model.get("Scope") or "REGIONAL"
        if not name or not acl_id:
            return ProgressEvent(
                status=OperationStatus.SUCCESS,
                resource_model=model,
                custom_context=request.custom_context,
            )
        try:
            lock = wafv2.get_web_acl(Name=name, Scope=scope, Id=acl_id)["LockToken"]
            wafv2.delete_web_acl(
                Name=name, Scope=scope, Id=acl_id, LockToken=lock
            )
        except Exception:  # noqa: BLE001 — treat missing as deleted
            pass
        return ProgressEvent(
            status=OperationStatus.SUCCESS,
            resource_model=model,
            custom_context=request.custom_context,
        )

    def list(
        self, request: ResourceRequest[WAFv2WebACLProperties]
    ) -> ProgressEvent[WAFv2WebACLProperties]:
        raise NotImplementedError


class WAFv2WebACLAssociationProvider(
    ResourceProvider[WAFv2WebACLAssociationProperties]
):
    TYPE = "AWS::WAFv2::WebACLAssociation"
    SCHEMA = _ASSOC_SCHEMA

    def create(
        self, request: ResourceRequest[WAFv2WebACLAssociationProperties]
    ) -> ProgressEvent[WAFv2WebACLAssociationProperties]:
        model = request.desired_state
        wafv2 = request.aws_client_factory.wafv2
        resource_arn = model["ResourceArn"]
        web_acl_arn = model["WebACLArn"]
        wafv2.associate_web_acl(WebACLArn=web_acl_arn, ResourceArn=resource_arn)
        return ProgressEvent(
            status=OperationStatus.SUCCESS,
            resource_model=model,
            custom_context=request.custom_context,
        )

    def read(
        self, request: ResourceRequest[WAFv2WebACLAssociationProperties]
    ) -> ProgressEvent[WAFv2WebACLAssociationProperties]:
        model = request.desired_state
        wafv2 = request.aws_client_factory.wafv2
        resource_arn = model.get("ResourceArn")
        if not resource_arn:
            return ProgressEvent(
                status=OperationStatus.FAILED,
                message="ResourceArn required",
                error_code="NotFound",
                resource_model=model,
            )
        try:
            resp = wafv2.get_web_acl_for_resource(ResourceArn=resource_arn)
        except Exception as e:  # noqa: BLE001
            return ProgressEvent(
                status=OperationStatus.FAILED,
                message=str(e),
                error_code="NotFound",
                resource_model=model,
            )
        web_acl = resp.get("WebACL") or {}
        arn = web_acl.get("ARN") or web_acl.get("Arn")
        return ProgressEvent(
            status=OperationStatus.SUCCESS,
            resource_model={
                "ResourceArn": resource_arn,
                "WebACLArn": arn or model.get("WebACLArn"),
            },
            custom_context=request.custom_context,
        )

    def delete(
        self, request: ResourceRequest[WAFv2WebACLAssociationProperties]
    ) -> ProgressEvent[WAFv2WebACLAssociationProperties]:
        model = request.desired_state
        wafv2 = request.aws_client_factory.wafv2
        resource_arn = model.get("ResourceArn")
        if resource_arn:
            try:
                wafv2.disassociate_web_acl(ResourceArn=resource_arn)
            except Exception:  # noqa: BLE001
                pass
        return ProgressEvent(
            status=OperationStatus.SUCCESS,
            resource_model=model,
            custom_context=request.custom_context,
        )

    def update(
        self, request: ResourceRequest[WAFv2WebACLAssociationProperties]
    ) -> ProgressEvent[WAFv2WebACLAssociationProperties]:
        # create-only properties — replace via delete+create if needed
        raise NotImplementedError

    def list(
        self, request: ResourceRequest[WAFv2WebACLAssociationProperties]
    ) -> ProgressEvent[WAFv2WebACLAssociationProperties]:
        raise NotImplementedError


PROVIDERS: dict[str, type[ResourceProvider]] = {
    "AWS::WAFv2::WebACL": WAFv2WebACLProvider,
    "AWS::WAFv2::WebACLAssociation": WAFv2WebACLAssociationProvider,
}
