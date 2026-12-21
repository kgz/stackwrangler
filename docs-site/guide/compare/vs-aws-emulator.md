---
description: AWS Emulator vs StackWrangler. AWS documents that the emulator does not evaluate IAM the way AWS does. StackWrangler runs IAM_ENFORCEMENT=1 so wrong policies AccessDenied locally.
---

# vs AWS Emulator

**Answer:** Use **AWS Emulator** for AWS’s official local API, fidelity scores, and agent skill. Use **StackWrangler** when a local `apply` must **AccessDenied** on a wrong workload role, resource policy, or trust hop before staging.

**AWS Emulator** is AWS’s official local emulator (announced November 2026). It is strong for API schema, validation errors, and published fidelity scores. Terraform / CDK can often create resources against a local endpoint.

AWS’s [security page](https://docs.aws.amazon.com/emulator/latest/userguide/security.html) is explicit: the emulator does not evaluate IAM policies and resource-based policies the way AWS does. Do not use it to test IAM policies, permissions boundaries, bucket policies, or KMS key policies. Some services evaluate IAM for users and roles created in the emulator, but not the same way as AWS. The emulator never denies a request signed with its own key. A request that AWS denies might succeed in the emulator.

That is the staging failure mode: tests go green locally, then the first real call returns AccessDenied.

## Choose AWS Emulator if

- You want the emulator AWS maintains, with per-service fidelity scores
- You will catch IAM on real AWS (sandbox or staging)
- Schema / apply shape is the job, and security testing is out of scope

## Choose StackWrangler if

- Your pain is **false-green IAM** — agents and humans `apply` locally and need **AccessDenied** when the principal hop is wrong
- You want CLI + **console** + IaC on one local account with `IAM_ENFORCEMENT=1` on by default
- You care about deny-path smokes, not only `create-*`

## What each tool is for

Static policy linters check **shape**. Schema emulators check **API shape**. Call-time **principal → action → resource** is a different check. AWS tells you not to use AWS Emulator for that check. StackWrangler’s bar is LocalEmu with **`IAM_ENFORCEMENT=1`**, then patches, console, and smokes so a green `tofu apply` is not false confidence before staging.

IAM on StackWrangler is **Partial** — see [Completeness](../completeness). Staging still owns SCPs, quotas, and org reality.

## Spine

Same local AWS-shaped account job, with IAM that denies. See [Compare](./) · [vs LocalStack](./vs-localstack) · [Use case — OpenTofu → Expo + IAM](../use-cases/opentofu-expo-iam).

Not affiliated with Amazon Web Services.
