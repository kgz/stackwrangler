# slice: schedule

Scheduled cleanup Lambda: an EventBridge rule (`rate(1 minute)`, explicit name)
invokes a Lambda that sweeps expired items from a DynamoDB table.

- `serverless.yml` — what the real stack declares (`events: - schedule`).
- `template.yaml` — the CloudFormation Serverless Framework generates for it
  (`AWS::Events::Rule` + `AWS::Lambda::Permission` for `events.amazonaws.com`).
  The smoke deploys this one; Serverless Framework itself is not required.
- `src/index.js` — stub sweeper. Logs `sweep-tick` per invocation.

```bash
./bin/awsbox up
./smokes/messaging/events-schedule-smoke.sh
```

Smoke (`events-schedule-smoke.sh`) asserts: at least 2 invocations in 3 minutes, none after
`disable-rule`; a rule without the invoke permission never fires the target.

Emulator behaviour comes from `localemu-patches/init/start.d/20-events-schedule.py`
(disable/delete stop the job; Lambda targets need an `events.amazonaws.com`
grant). Recreate the stack after pulling it: `./bin/awsbox up`.

Timings: `AWSBOX_SCHEDULE_WINDOW` (default 180s) and `AWSBOX_SCHEDULE_QUIET`
(default 90s).

Cadence ([#317](https://github.com/kgz/awsl/issues/317)):
`./smokes/messaging/events-schedule-cadence-smoke.sh` (~4-5 min wall clock) asserts
a non-wildcard `cron(M H D MON ? YEAR)` and `cron(M H ? * <weekday> *)` fire in
their own UTC minute (never early), a cron for another weekday stays quiet,
`rate(2 minutes)` scheduled events are 120s apart, and a rule created `DISABLED` fires only
after `enable-rule`. Timings: `AWSBOX_CADENCE_LATE` (default 45s cold-start
slack), `AWSBOX_CADENCE_RATE_DEADLINE` (default 330s).

The patch translates AWS `cron()` weekdays (1-7 = SUN-SAT) to the `crontab`
library's (josiahcarlson) 0-6 and ticks on the minute, so `rate(N minutes|hours|days)`
is aligned to the clock (`*/N`), not to rule creation time. An N-minute cadence
holds only when N divides 60 (e.g. `rate(7 minutes)` resets each hour). `L`, `W`, `#` are not supported.
