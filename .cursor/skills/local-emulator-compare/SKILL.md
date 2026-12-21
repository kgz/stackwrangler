---
name: local-emulator-compare
description: >-
  Run honest loopback scenario checks for StackWrangler against the internal
  comparison catalog. Use when developing or changing a service or behaviour,
  comparing local AWS emulators, scoring No SFTP / No listener / Error cells,
  adding footnotes, or answering whether a compare miss is a setup issue or
  verified product behaviour.
---

# Local emulator compare

Honest local comparison only. Real AWS stays untouched unless the user explicitly approves a write in the current turn.

Internal results, not published on the docs site:

- Catalog and notes: `docs/local-emulator-compare/scenarios.md`
- Scored table: `docs/local-emulator-compare/ScenarioResults.vue`
- Progress counts: `docs/local-emulator-compare/compare-progress.json`

Do not add these files, the progress UI, or a scenarios nav link under `docs-site/`.

Read [reference.md](reference.md) before scoring a special cell or writing a footnote.

## Development checks

Use this skill during development, not only for a full comparison pass.

When a change touches a service or behaviour:

1. Open `docs/local-emulator-compare/ScenarioResults.vue` and select the rows whose category or case covers that service or behaviour.
2. Run those scenario checks against the local stack. Follow the hard rules below. Use Core for IAM rows and Full Mode when the hop needs it.
3. Record each miss in the internal table and notes. Link a new StackWrangler miss to its ticket.
4. Recompute match counts from the table. Update `scenarios.md` and `compare-progress.json`.
5. Do not publish the catalog, scores, or progress UI on the public docs site.

If the local stack is down, start it with `./bin/stackwrangler up` before scoring. A setup miss is retested. It is not recorded as **Error**, **No SFTP**, or **No listener**.

## User feedback (required)

These came from the owner. Follow them on every compare pass and every explanation.

- Add on hover what the error was. If it was a local setup issue rather than actual behaviour, it needs to be tested again.
- **No listener** and other special labels must be explained. Say whether the cell is a setup issue or a software behaviour issue/gap.
- Whenever a result is **Error**, **No SFTP**, **No listener**, or another non-standard outcome, add a RuneScape-wiki-style numbered annotation with a proper explanation of the reason/issue.
- We cannot blindly put **Error**. Only verified behaviour issues go there, not an error that was caused by setup.
- Explain whether each remaining special outcome is a confirmed issue with the software or how we are using the tool.
- Do not write notes that sound like the feature exists and we failed to test it. If there was no SFTP listener, say no SFTP login ran.
- We need to be super clear on these errors. Not just guessing or half-assing the reason.

## Hard rules

1. Dial `127.0.0.1` / `localhost` / `::1` only. Refuse any other host.
2. Never create, update, or delete real AWS resources. Never `docker push` or otherwise call `amazonaws.com`.
3. IAM deny/allow rows use a created IAM user or assumed-role session on that tool. Admin/root keys are for setup only.
4. Data-plane rows may use admin keys only when the row checks whether the hop runs.
5. Run LocalEmu with `IAM_ENFORCEMENT=1` and Floci with `FLOCI_SERVICES_IAM_ENFORCEMENT_ENABLED=true`. Mark those columns `*`.
6. Score the AWS column from IAM/service rules unless real AWS was actually called. If real AWS was not called, every AWS cell stays the rule baseline and the page says **Not checked**.
7. A setup or harness failure is not a product result. Fix the invocation and retest. Do not leave **Error**, **No SFTP**, or **No listener** on a setup miss.
8. A special cell needs observed evidence from the retest. Guessing is not allowed.
9. Hover `title` and the numbered footnote use the same observed-evidence text.
10. Linux-first host copy. Do not lead public docs with WSL.

## When a cell is not Allow/Deny

Stop and classify before writing the table:

| Label | Use only when |
|-------|----------------|
| **No SFTP** | `CreateServer` succeeded, the server was `ONLINE`, and no SFTP server accepted a login |
| **No listener** | The control-plane call succeeded, and the data-plane endpoint this pass required was not reachable on `127.0.0.1` |
| **Error** | The data-plane call ran and failed for a verified product reason other than IAM |
| **Not checked** | The probe was not run |

If the first run failed because Docker was missing, `RDS_DOCKER_BACKEND` was off, the Transfer server was still `STARTING`, the probe hit another tool's leftover port, or the client used the wrong key/endpoint, that is setup. Retest.

## Required retest before a special score

Do the matching retest. Then write the note from that retest, not from the first failed pass.

- Lambda, S3 notification, ECR, ECS, RDS: remount `/var/run/docker.sock`. LocalEmu RDS also needs `RDS_DOCKER_BACKEND=1`.
- Transfer: wait until `DescribeServer` is `ONLINE`. Then scan host loopback listeners, container listeners, and SSH banners. Do not treat an open TCP port as SFTP unless it returns an `SSH-` banner.
- RDS: record Describe address/port, whether the DB container published a host port, `SELECT 1` on the Describe address, and the `127.0.0.1` result.
- ECR: record `repositoryUri`, `GetAuthorizationToken` proxy endpoint, `/v2/` on the tool's loopback port, `docker login`, and `docker push` output.
- StackWrangler Transfer/RDS/ECR/Lambda/S3 notification/ECS: use Full Mode when Core cannot run the hop.

Scan every emulator-owned loopback port. Do not assume SFTP is on `2222`/`2223`. A leftover listener from another tool is not the target under test.

## Footnotes

Every **No SFTP**, **No listener**, and **Error** cell gets a superscript link such as `<sup><a href="#scenario-note-1">1</a></sup>`.

The note lists what was called, the control-plane result, what was probed, and the exact client or protocol result. See [reference.md](reference.md) for the note checklist and examples.

Forbidden note wording:

- "could not be tested"
- "no listener" with no probe named
- a guessed cause
- a Docker IP copied from an earlier pass
- a setup failure written as product behaviour

## After the table

1. Recompute match counts from the table. Do not reuse an old score.
2. Update `docs/local-emulator-compare/scenarios.md`, `ScenarioResults.vue`, and `compare-progress.json` together.
3. Link a StackWrangler miss to its ticket.
4. Keep the catalog, scored table, notes, and progress UI out of `docs-site/`.
5. If the user asks what a special cell means, answer from the note and the retest evidence. Say whether it is verified product behaviour, a loopback scoring rule, or a setup miss that was retested.
