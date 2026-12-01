# EventBridge console create / detail

Console **Create rule** (`/events/create`) and **Create event bus** (`/events/buses/create`) call LocalEmu `PutRule` / `CreateEventBus`. Rule detail (`/events/rules/:name?bus=…`) shows pattern/schedule and targets.

**Status:** partial · Create + rule detail shipped in [#552](https://github.com/kgz/awsl/issues/552) (PR [#623](https://github.com/kgz/awsl/pull/623)). Delete/edit/put-targets: [#630](https://github.com/kgz/awsl/issues/630).

## Sequence

1. Open `/events` → **Create rule** (`/events/create`), or `/events/buses` → **Create event bus**.
2. Submit → LocalEmu `PutRule` / `CreateEventBus` → rule detail at `/events/rules/:name?bus=…` (or buses list).
3. Detail **Targets** tab lists put-targets; edit/delete follow the wired chrome.
4. CLI / schedule path: `./smokes/messaging/events-schedule-smoke.sh` · API: `./smokes/messaging/events-smoke.sh`.

## Prove it

```bash
./smokes/messaging/events-smoke.sh
./smokes/messaging/events-schedule-smoke.sh
./smokes/messaging/events-authz-smoke.sh
cd console && yarn playwright test e2e/eventbridge-rules.spec.ts
```

Matrix: [smoke-matrix](https://github.com/kgz/stackwrangler/blob/main/docs/smoke-matrix.md) · EventBridge.

## Console

![Rules list](/assets/console/eventbridge-rules.png)

![Create rule](/assets/console/eventbridge-create-rule.png)

![Create event bus](/assets/console/eventbridge-create-bus.png)

![Rule detail](/assets/console/eventbridge-rule-detail.png)

Shots from `./bin/docs-capture.sh`. Detail seed: `docs-632-rule` on bus `default` with event pattern source `stackwrangler.docs`.
