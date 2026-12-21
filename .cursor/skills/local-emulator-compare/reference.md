# Local emulator compare reference

## Pass shape

- Same scenario on each tool.
- Loopback only.
- Fetch the pass date from the command line when writing the internal report.
- Record image/version, enforcement flags, published ports, and whether the Docker socket was mounted.
- Keep IAM probes on a created user. Do not prove IAM with admin keys.

Typical local endpoints from the 19 Dec 2026 pass. Recheck them on a new pass; do not assume they are still current.

| Tool | Notes |
|------|--------|
| StackWrangler | Core for IAM. Full Mode for Transfer, RDS, ECR, Lambda, S3 notification, ECS |
| AWS Emulator | HTTPS API. Request auth on. Load keys from that run's credentials file. Do not print secrets |
| LocalEmu | `IAM_ENFORCEMENT=1`. Root key may be required for setup once enforcement is on |
| Floci | Enforcement on. `test`/`test` may bypass enforcement; IAM probes still use a created user |

## Setup misses that must be retested

These showed up as **Error** or **No listener** when the harness was wrong:

- LocalEmu/Floci container started without `/var/run/docker.sock` (Lambda, S3 notification, Floci ECR, Floci ECS)
- LocalEmu started without `RDS_DOCKER_BACKEND=1` (RDS looked unreachable)
- Transfer scored while `DescribeServer` was still `STARTING`
- SFTP client aimed at another tool's leftover port
- RDS/ECR client aimed at a published API port that is not the data plane

After the retest, the table uses the retest result.

## How to verify Transfer

1. `CreateServer`, `CreateUser`, `ImportSshPublicKey`.
2. Poll `DescribeServer` until `ONLINE` or a timeout. Record `State`, `Endpoint`, and whether a host key fingerprint exists.
3. List host loopback listeners and the tool's own listeners.
4. Read an SSH banner from each candidate. `SSH-` is required before calling it SFTP.
5. Run `sftp` only against a confirmed SSH listener.
6. If `CreateServer` is `ONLINE` and no SSH banner exists, score **No SFTP**. The note must say no SFTP login ran.

A host key fingerprint is control-plane metadata. It does not prove an SFTP server is listening.

## How to verify RDS

1. `CreateDBInstance` and wait for `available`.
2. Record Describe `Address` and `Port`.
3. Record whether the DB container published a host port.
4. Try TCP and `SELECT 1` on the Describe address.
5. Try TCP and `SELECT 1` on `127.0.0.1` with the Describe port.
6. If the database answers on a Docker-bridge address and `127.0.0.1` times out or refuses, score **No listener** for this loopback pass. The note must say both results.

Do not copy a Docker IP from a previous run. Read it from the current Describe.

## How to verify ECR

1. `CreateRepository`. Record `repositoryUri`.
2. `GetAuthorizationToken`. Record `proxyEndpoint`.
3. Probe `/v2/` on the tool's loopback API port and any published registry port.
4. If a loopback registry answers, `docker login` and `docker push`.
5. If create returns an `amazonaws.com` URI and no loopback registry exists, score **No listener**. Do not push to real AWS.
6. If login works and push fails with a product error, score **Error** and quote the push error.

## Note checklist

Each footnote answers:

1. Which control-plane call ran, and what it returned
2. What state/endpoint/URI came back
3. Which ports or addresses were probed
4. The exact client, banner, HTTP, or SQL result
5. Why that produced **No SFTP**, **No listener**, or **Error**

Write observed facts. If the database worked on a Docker address, say that. If the pass required loopback, say that.

## Examples of clear notes

**No SFTP.** `CreateServer` succeeded. `DescribeServer` reached `ONLINE` and returned a host key fingerprint. `Endpoint` was empty. After `ONLINE`, the emulator still listened only on its API/registry ports. None of those ports returned an SSH banner. `sftp` failed during banner exchange, so no SFTP login ran.

**No listener (RDS).** `CreateDBInstance` reached `available` and started a database container with no host port published. Describe returned the tool's Docker-bridge address and port. `SELECT 1` worked on that address. `127.0.0.1` on that port timed out. This pass dialled `127.0.0.1` only.

**No listener (ECR).** `CreateRepository` succeeded and returned an `amazonaws.com` URI. `GetAuthorizationToken` returned the same `amazonaws.com` proxy endpoint. The container still listened only on the API port. `GET /v2/` on the loopback API port returned HTTP 403. No loopback registry accepted a push.

**Error (ECR).** `CreateRepository` succeeded and returned a loopback registry URI. `GET /v2/` returned HTTP 401 with a registry challenge. `docker login` succeeded. `docker push` uploaded a layer, then failed with the product error text.

## Answering "is this a setup issue?"

- Setup: the first result came from a missing socket, missing env, early Transfer state, wrong port, or another harness mistake. Retest. Do not keep the setup label.
- Product: the retest used the documented invocation and the hop still failed. Keep the special label and the evidence note.
- Scoring rule: the product hop worked on a non-loopback address, and this pass required `127.0.0.1`. Keep **No listener**, and say both facts in the note.
