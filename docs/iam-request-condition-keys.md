# IAM request-parameter condition keys

Keys that come from **API request parameters** (not service-origin context). Stock LocalEmu `_build_conditions` sets globals (`aws:PrincipalArn`, `aws:RequestedRegion`, …), tag keys (`aws:RequestTag/*`, `aws:TagKeys`, `aws:ResourceTag/*`), and a few S3 access-point keys. Patches add `iam:PassedToService` ([oidc.md](oidc.md)) and `sns:Protocol` / `sns:Endpoint` on Subscribe (#518).

Service-origin keys (`kms:ViaService`, calling-service `aws:SourceArn` / `aws:SourceAccount`) are separate — see [#223](https://github.com/kgz/awsl/issues/223). Policy simulation without wiring ContextEntries is [#517](https://github.com/kgz/awsl/issues/517).

## Populated (request-parameter)

| Key | When | Smoke |
|-----|------|-------|
| `sns:Protocol`, `sns:Endpoint` | `sns:Subscribe` from `Protocol` / `Endpoint` | `./smokes/messaging/sns-subscribe-conditions-smoke.sh` |
| `aws:RequestTag/*`, `aws:TagKeys` | tag-on-create params (`Tags` / `TagSet`; EC2 `TagSpecifications` via #664) | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| `ec2:Vpc`, `ec2:ResourceTag/*` | CreateSecurityGroup `VpcId`; later SG calls from moto group | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` |
| `ec2:CreateAction` | Implicit `ec2:CreateTags` when TagSpecifications present on Create* (value = parent API name) | `./smokes/security/ec2-vpc-condition-keys-smoke.sh` · [#669](https://github.com/kgz/stackwrangler/issues/669) |
| `iam:PassedToService` | PassRole field scan | `./smokes/security/oidc-smoke.sh` |
| `iam:PermissionsBoundary` | `CreateRole` from request; role-policy ops from target role boundary | `./smokes/security/iam-permissions-boundary-key-smoke.sh` · [#525](https://github.com/kgz/stackwrangler/issues/525) |
| `iam:PolicyARN` | `Attach`/`Detach` Role/User/Group Policy from request `PolicyArn` | `./smokes/security/iam-policy-arn-condition-smoke.sh` · [#648](https://github.com/kgz/stackwrangler/issues/648) |
| `lambda:FunctionArn` | Create from `FunctionName`; Get/Update/Delete from mapping | `./smokes/security/lambda-esm-function-arn-smoke.sh` · [#650](https://github.com/kgz/stackwrangler/issues/650) |

`ec2:CreateSecurityGroup` evaluates **two** resource ARNs (VPC + `security-group/*`); both must Allow — same as AWS ([#813](https://github.com/kgz/stackwrangler/issues/813)).

**Local vs real:** a sad path that Allows only when `ec2:CreateAction=CreateVpc` on `CreateSecurityGroup` is **denied locally** but **succeeded on real AWS** (2026-12-01). Keep the local assertion; do not weaken without request-context analysis. See [parity-cut-suites.md](parity-cut-suites.md).

## Gaps (documented request keys the enforcer does not set yet)

Focus: services on the local serverless / authz path. Not an exhaustive SAR dump.

| Service | Missing request-parameter keys (examples) | Notes |
|---------|---------------------------------------------|-------|
| **KMS** | `kms:EncryptionContext`, `kms:EncryptionContextKeys`, `kms:EncryptionAlgorithm`, `kms:KeyUsage` / `kms:KeySpec` (CreateKey), `kms:BypassPolicyLockoutSafetyCheck`, grant constraint keys | Crypto-context conditions common in least-privilege; ViaService is [#223](https://github.com/kgz/awsl/issues/223). Matching `app=billing` Encrypt/Decrypt denied on 19 Dec 2026: [#1031](https://github.com/kgz/stackwrangler/issues/1031) |
| **DynamoDB** | `dynamodb:LeadingKeys`, `dynamodb:Attributes`, `dynamodb:Select`, `dynamodb:ReturnValues`, `dynamodb:ReturnConsumedCapacity` | FGAC / attribute-level policies fail closed. Allowed `user1` GetItem denied on 19 Dec 2026: [#1032](https://github.com/kgz/stackwrangler/issues/1032). Allowed `Attributes` GetItem denied: [#1039](https://github.com/kgz/stackwrangler/issues/1039). Allowed `Select` `COUNT` Query denied: [#1059](https://github.com/kgz/stackwrangler/issues/1059). Allowed `ReturnValues` `NONE` UpdateItem denied: [#1060](https://github.com/kgz/stackwrangler/issues/1060). `GetItem` with `ReturnConsumedCapacity` `TOTAL` allowed when the policy required `NONE` or absent: [#1063](https://github.com/kgz/stackwrangler/issues/1063) |
| **S3** | `s3:prefix`, `s3:delimiter`, `s3:x-amz-acl`, `s3:x-amz-server-side-encryption`, `s3:x-amz-copy-source`, `s3:VersionId`, `s3:object-lock-*`, … | List/Get scoping by prefix is a frequent gap. Allowed prefix, delimiter, AES256, and ACL calls denied on 19 Dec 2026: [#1030](https://github.com/kgz/stackwrangler/issues/1030) |
| **Lambda** | `lambda:Principal`, `lambda:FunctionUrlAuthType`, `lambda:CodeSigningConfigArn`, `lambda:SecurityGroupIds` / `lambda:SubnetIds`, `lambda:EventSourceToken`, … | AddPermission / URL / VPC create paths. Allowed `AddPermission` for `s3.amazonaws.com` denied on 20 Dec 2026: [#1066](https://github.com/kgz/stackwrangler/issues/1066). Conditioned `AWS_IAM` `CreateFunctionUrlConfig` denied: [#1064](https://github.com/kgz/stackwrangler/issues/1064) |
| **SQS** | mostly tag/resource today; few exclusive request keys | Low urgency vs SNS Subscribe |
| **Secrets Manager** | `secretsmanager:Name`, `secretsmanager:Resource/AllowPublicPolicy`, … | Name-based Allows |
| **STS** | `sts:ExternalId` is evaluated via trust; `sts:RoleSessionName` / `sts:SourceIdentity` / `sts:TransitiveTagKeys` as request keys may be incomplete | Multi-account ExternalId covered in smoke |
| **SNS** (beyond Subscribe) | Protocol/Endpoint on other subscription ops if AWS sets them from stored subscription | Subscribe fixed in #518 |

The 19 Dec 2026 local comparison measured the S3, KMS, and DynamoDB misses above and filed [#1030](https://github.com/kgz/stackwrangler/issues/1030), [#1031](https://github.com/kgz/stackwrangler/issues/1031), and [#1032](https://github.com/kgz/stackwrangler/issues/1032).
