# Code scanning triage (CodeQL + related CI)

Agents and humans: treat security CI results with a **local-emulator threat model**. This repo is not a multi-tenant SaaS; the runtime is Docker/LocalEmu on a developer machine. Full agent rule: [.cursor/rules/codeql-emulator-triage.mdc](../.cursor/rules/codeql-emulator-triage.mdc). Summary in [AGENTS.md](../AGENTS.md).

## Config

| Piece | Role |
|-------|------|
| [.github/workflows/codeql.yml](../.github/workflows/codeql.yml) | Advanced CodeQL on `main` / PRs |
| [.github/codeql/codeql-config.yml](../.github/codeql/codeql-config.yml) | `paths-ignore`: `design/**`, `examples/**`, `docs-site/**`, `testdata/**` |

Ignore lists cut mock/sample noise. **Existing** alerts under ignored paths may still show until dismissed.

## Triage outcomes

| Outcome | When | Action |
|---------|------|--------|
| **Dismiss** | By-design local behaviour or analyzer name-confusion | GitHub alert → dismiss with reason + one-line comment pointing here |
| **Suppress in tree** | Rare; prefer path ignore or `# noqa` next to intentional bind | Keep comment citing this doc |
| **Optional hardening** | Real hygiene but breaks AWS-parity if done naively | Debt only if user wants it; do not block releases |
| **Fix** | Trust-boundary leak, real secret, reachable shipped CVE, unsafe `console/` sink | Issue + PR with smoke coverage |

## Common LocalEmu false positives

1. **Bind all interfaces** — private DNS, Transfer SFTP, ELBv2 listeners, ephemeral port allocate. Required so containers and host tooling can reach the emulator the way they reach AWS endpoints.
2. **“Clear-text secret” logs** — variables named `secret` / proximity to `MasterUserPassword` when the log line prints an ARN, id list, or boolean. A common trigger is a case-insensitive lookup that loops over every `request.items()` (e.g. `_request_flag`) after `MasterUserPassword` was written into that dict: CodeQL treats any returned value as the password. Read canonical keys with `request.get("DBClusterIdentifier")` before logging ids (`20-rds-mysql.py`, #988).
3. **Local secret meta files** — e.g. RDS host-port JSON under the stack data dir so published ports survive restart. Local-only; not a cloud KMS story.
4. **Design mocks** — static `design/stackwrangler-console/` JS using `innerHTML` for OD previews.
5. **Example egress / SSRF** — smoke Lambdas that fetch `event.publicUrl` / `peerUrl` on purpose ([examples/serverless-v3-rest/slices/egress](../examples/serverless-v3-rest/slices/egress/)).

## What we still care about

- Real credentials in git, images, or logs
- Console XSS / open redirects that affect the React app users run
- Dependencies we ship whose vulnerable code is on the local API path
- Anything that surprises a user who followed README “local only” and still loses host or cloud secrets

When unsure: dismiss with a written reason, or ask the maintainer — do **not** open a pile of lookalike security tickets.

## Cut hygiene

Open alerts are cleared (fix or dismiss) on **every** product cut, not only a Security/deps-themed cut. Group remaining real work into one hygiene ticket for that cut (`Hygiene: code scanning for vX.Y.Z`). Same pattern for Dependabot. See [versioning.md — Cut hygiene](versioning.md#cut-hygiene-every-cut--code-scanning--dependabot) and the `release-version` skill.

### Ignored Serverless v3 example lockfile alerts

`examples/serverless-v3-rest` and `examples/serverless-v3-rest/slices/domain-manager` intentionally stay on `serverless@3` (v4 is covered by `examples/serverless-v4-*`; `.github/dependabot.yml` ignores `serverless` and `serverless-domain-manager` majors). Transitive alerts that have no compatible fix without bumping `serverless` to v4 are example-only devDependencies (never shipped in product images or `console/`):

| Package | Why ignored / dismissed (`not_used`) |
|---------|--------------------------------------|
| `decompress` (`<=4.2.1`) | No patched version exists upstream; pulled by `serverless@3` / `@serverless/utils`. |
| `simple-git` (`<=3.36.0`) | Pulled by `@serverless/dashboard-plugin` via CJS `require('simple-git')()`; `simple-git@4` dropped the CJS default function export (`@simple-git/argv-parser` is overridden to `2.0.1`). |
| `glob` (`7.2.3`) | Pulled by `archiver-utils` / `yamljs` callback API `glob(pattern, opts, cb)` under `serverless@3`; `glob@9+` removed callbacks (`glob@>=10` is overridden to `^14.0.9`). |
| `aws-sdk` (`2.x`) | AWS SDK v2 end-of-support region-validation advisory (no patched v2); pulled by `serverless@3` and `serverless-localstack`. |
