# Transfer connector: S3 → remote SFTP

Outbound connector (`StartFileTransfer`) pushes from S3 to a remote SFTP. Lambda may create the tenant connector. Authz: missing `s3:GetObject` / secret / `kms:Decrypt`, trust scoped wrong, PassRole deny.

**Status:** partial · Console: Transfer → Connectors (list/create/delete/test-connection) · Gaps: retrieve/AS2 [#314](https://github.com/kgz/stackwrangler/issues/314) · Doc screenshot backlog if needed

SFTP client (`paramiko`) is shipped as wheels under `localemu-patches/wheels/` — no PyPI at boot (#315).

## Sequence

1. Provision connector + credentials secret (CLI or console **Create connector**).
2. Console **Connectors** lists URL, access role, secret id, trusted host keys; **Test connection** / **Delete** on detail.
3. `start-file-transfer`; watch success / CloudWatch-shaped events the smoke asserts.
3. Sad: permission holes; wrong host key.

## Prove it

```bash
./smokes/transfer/transfer-connector-smoke.sh
console/e2e/transfer-connectors.spec.ts
```

Smoke also drops LocalEmu public egress and asserts vendored `paramiko` still imports.
