import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Notices } from '../components/ServiceUi'
import { createConnector } from '../lib/transfer-connectors'

function parseHostKeys(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function TransferConnectorCreatePage() {
  const navigate = useNavigate()
  const [url, setUrl] = useState('sftp://sftp:22')
  const [accessRole, setAccessRole] = useState('')
  const [loggingRole, setLoggingRole] = useState('')
  const [userSecretId, setUserSecretId] = useState('')
  const [hostKeys, setHostKeys] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onCreate() {
    const trimmedUrl = url.trim()
    const trimmedRole = accessRole.trim()
    const trimmedSecret = userSecretId.trim()
    if (!trimmedUrl || !trimmedRole || !trimmedSecret) {
      setError('URL, access role, and user secret id are required')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const id = await createConnector({
        url: trimmedUrl,
        accessRole: trimmedRole,
        loggingRole,
        userSecretId: trimmedSecret,
        trustedHostKeys: parseHostKeys(hostKeys),
      })
      navigate(`/transfer/connectors/${encodeURIComponent(id)}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="aws-h1">Create connector</h1>
      <p className="aws-desc">
        Create an SFTP connector that Transfer Family uses to push objects from
        S3 to a remote host. URL must look like <code>sftp://host[:port]</code>.
      </p>
      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-card-body aws-form-stack">
          <div className="aws-form-section">
            <h2 className="aws-section-title">SFTP connector</h2>
            <div className="aws-field">
              <label className="aws-label" htmlFor="connector-url">
                URL <span className="req">*</span>
              </label>
              <input
                className="aws-input"
                id="connector-url"
                name="url"
                type="text"
                autoComplete="off"
                placeholder="sftp://sftp:22"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                data-testid="transfer-connector-url"
              />
              <p className="aws-hint">
                Remote SFTP endpoint. LocalEmu often uses the compose{' '}
                <code>sftp</code> / legacy-sftp host.
              </p>
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="access-role">
                Access role ARN <span className="req">*</span>
              </label>
              <input
                className="aws-input"
                id="access-role"
                name="accessRole"
                type="text"
                autoComplete="off"
                placeholder="arn:aws:iam::000000000000:role/xfer-access"
                value={accessRole}
                onChange={(e) => setAccessRole(e.target.value)}
                data-testid="transfer-connector-access-role"
              />
              <p className="aws-hint">
                Assumed by Transfer to read S3 and the Secrets Manager user
                secret.
              </p>
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="logging-role">
                Logging role ARN
              </label>
              <input
                className="aws-input"
                id="logging-role"
                name="loggingRole"
                type="text"
                autoComplete="off"
                placeholder="Optional"
                value={loggingRole}
                onChange={(e) => setLoggingRole(e.target.value)}
                data-testid="transfer-connector-logging-role"
              />
              <p className="aws-hint">
                Optional. Events go to{' '}
                <code>/aws/transfer/&lt;connector-id&gt;</code>.
              </p>
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="secret-id">
                User secret id <span className="req">*</span>
              </label>
              <input
                className="aws-input"
                id="secret-id"
                name="userSecretId"
                type="text"
                autoComplete="off"
                placeholder="stackwrangler/transfer-out/demo/sftp"
                value={userSecretId}
                onChange={(e) => setUserSecretId(e.target.value)}
                data-testid="transfer-connector-secret"
              />
              <p className="aws-hint">
                Secrets Manager secret with Username + Password or PrivateKey
                JSON.
              </p>
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="host-keys">
                Trusted host keys
              </label>
              <textarea
                className="aws-input"
                id="host-keys"
                name="trustedHostKeys"
                rows={4}
                placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI… host"
                value={hostKeys}
                onChange={(e) => setHostKeys(e.target.value)}
                data-testid="transfer-connector-host-keys"
              />
              <p className="aws-hint">
                One key per line (<code>ssh-keyscan</code> form). Leave empty
                and use Test connection to learn the host key.
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="aws-toolbar" style={{ marginTop: 16 }}>
        <Link className="btn btn-normal" to="/transfer/connectors">
          Cancel
        </Link>
        <div className="spacer" />
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void onCreate()}
          data-testid="transfer-connector-create-submit"
        >
          Create connector
        </button>
      </div>
    </>
  )
}
