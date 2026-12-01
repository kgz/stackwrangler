# CloudFormation drift detection + stack notifications — honesty (#564)

Console chrome for **Detect stack drift** / drift status and **stack notification** (SNS `NotificationARNs`). Depth is **Partial** (display + permanently stubbed write actions).

## Drift detection

| Surface | Status |
|---------|--------|
| Stack info **Drift status** / **Last drift check time** | **Working** read — from `DescribeStacks` → `DriftInformation` (LocalEmu defaults to `NOT_CHECKED` / no check time) |
| Stack actions → **Detect drift** | **Not wired** (`disabled` + `title="To implement"`) — LocalEmu has no `DetectStackDrift` / `DescribeStackDriftDetectionStatus` / `DescribeStackResourceDrifts` path |
| Stack actions → **View drift results** | **Not wired** (`disabled` + `title="To implement"`) |
| Resources table per-resource drift | **Not shown** — resource drift stays `NOT_CHECKED` in the provider; no console column yet |

Do not treat a green UI as proof drift was computed. Detect/View stay stubbed until LocalEmu implements the drift APIs.

## Stack notifications (SNS)

| Surface | Status |
|---------|--------|
| Stack info **Notification options** | **Working** read — lists `NotificationARNs` from `DescribeStacks` (LocalEmu returns `[]`) |
| **Add notification ARN** on detail | **Not wired** (`disabled` + `title="To implement"`) |
| Create stack → Notification SNS ARN | **Not wired** (`disabled` + `title="To implement"`) — `CreateStack` in the console does not send `NotificationARNs`; LocalEmu store always exposes empty ARNs |

Updating notification ARNs on a live stack would need `UpdateStack` with `NotificationARNs` (and SNS publish on events). Neither is offered in the console today.

## Related

- StackSets + nested honesty: [cfn-stacksets-nested.md](cfn-stacksets-nested.md) (#95)
- Write UI: Create [#93](https://github.com/kgz/awsl/issues/93), Update/change sets [#94](https://github.com/kgz/awsl/issues/94)
- Write-path audit parent: [#147](https://github.com/kgz/awsl/issues/147)
- Status: [status.md](status.md) · OD mocks: `design/stackwrangler-console/screens/cloudformation-stack-detail.html`, `cloudformation-create-stack.html` (± drift results screen)
- Console e2e for Detect/View API calls: **parked** — no API to call; chrome assertions belong with stack detail when LocalEmu is free (`batch-resource-gate`)
- Doc follow-up (shots / interactions): [#885](https://github.com/kgz/stackwrangler/issues/885)
