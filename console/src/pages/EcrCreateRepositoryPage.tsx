import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { TO_IMPLEMENT } from '../components/S3Ui'
import { Mono, Notices } from '../components/ServiceUi'
import {
  createRepository,
  previewRepositoryUri,
} from '../lib/ecr'

type Mutability = 'MUTABLE' | 'IMMUTABLE'

export function EcrCreateRepositoryPage() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [mutability, setMutability] = useState<Mutability>('MUTABLE')
  const [scanOnPush, setScanOnPush] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const uriPreview = useMemo(() => previewRepositoryUri(name), [name])

  async function onCreate() {
    const repositoryName = name.trim()
    if (!repositoryName) {
      setError('Repository name is required')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const row = await createRepository({
        name: repositoryName,
        imageTagMutability: mutability,
        scanOnPush,
      })
      navigate(`/ecr/repositories/${encodeURIComponent(row.name)}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="aws-h1">Create repository</h1>
      <p className="aws-desc">
        Create a private repository to store, manage, and deploy container
        images. LocalEmu maps this form to <code>CreateRepository</code>; tag
        mutability, scan-on-push, and AES-256 encryption apply at creation.
      </p>
      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-card-body aws-form-stack">
          <div className="aws-form-section">
            <h2 className="aws-section-title">Repository details</h2>
            <div className="aws-field">
              <label className="aws-label" htmlFor="repository-name">
                Repository name <span className="req">*</span>
              </label>
              <input
                className="aws-input"
                id="repository-name"
                name="repositoryName"
                type="text"
                autoComplete="off"
                placeholder="my-repository"
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="ecr-create-name"
              />
              <p className="aws-hint">
                2–256 characters. Lowercase letters, numbers, hyphens,
                underscores, and forward slashes. Must start with a letter or
                number.
              </p>
            </div>
            <div className="aws-field">
              <label className="aws-label">Repository URI preview</label>
              <p className="aws-desc" style={{ margin: 0 }}>
                <Mono>{uriPreview}</Mono>
              </p>
              <p className="aws-hint">
                Derived from the repository name and the current region.
              </p>
            </div>
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Image tag mutability</h2>
            <ul className="aws-radio-list">
              <li>
                <label>
                  <input
                    type="radio"
                    name="tagMutability"
                    value="MUTABLE"
                    checked={mutability === 'MUTABLE'}
                    onChange={() => setMutability('MUTABLE')}
                    data-testid="ecr-mutability-mutable"
                  />
                  <span>
                    <strong>Mutable</strong>
                    <span className="sub">
                      Tags can be overwritten. Push the same tag again to
                      update the image.
                    </span>
                  </span>
                </label>
              </li>
              <li>
                <label>
                  <input
                    type="radio"
                    name="tagMutability"
                    value="IMMUTABLE"
                    checked={mutability === 'IMMUTABLE'}
                    onChange={() => setMutability('IMMUTABLE')}
                    data-testid="ecr-mutability-immutable"
                  />
                  <span>
                    <strong>Immutable</strong>
                    <span className="sub">
                      Tags cannot be overwritten. Prevents accidental image
                      replacement.
                    </span>
                  </span>
                </label>
              </li>
            </ul>
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Image scanning</h2>
            <div className="aws-field">
              <label>
                <input
                  type="checkbox"
                  name="scanOnPush"
                  checked={scanOnPush}
                  onChange={(e) => setScanOnPush(e.target.checked)}
                  data-testid="ecr-scan-on-push"
                />{' '}
                Scan on push
              </label>
              <p className="aws-hint">
                Scan images for known vulnerabilities when they are pushed.
                Findings appear on the Images tab when scanning is available.
              </p>
            </div>
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Encryption settings</h2>
            <ul className="aws-radio-list">
              <li>
                <label>
                  <input
                    type="radio"
                    name="encryption"
                    value="AES256"
                    checked
                    onChange={() => undefined}
                    data-testid="ecr-encryption-aes256"
                  />
                  <span>
                    <strong>AES-256</strong>
                    <span className="sub">
                      Server-side encryption with Amazon S3-managed keys. No
                      key configuration required.
                    </span>
                  </span>
                </label>
              </li>
              <li>
                <label>
                  <input
                    type="radio"
                    name="encryption"
                    value="KMS"
                    disabled
                    aria-disabled="true"
                    title={TO_IMPLEMENT}
                    data-testid="ecr-encryption-kms"
                  />
                  <span>
                    <strong>AWS KMS</strong>
                    <span className="sub">
                      Encrypt with a customer managed KMS key. Not wired in
                      this console yet.
                    </span>
                  </span>
                </label>
              </li>
            </ul>
          </div>

          <div className="aws-form-section">
            <h2 className="aws-section-title">Additional settings</h2>
            <div className="aws-field">
              <label className="aws-label">Tags</label>
              <button
                type="button"
                className="btn btn-normal"
                disabled
                aria-disabled="true"
                title={TO_IMPLEMENT}
              >
                Add tags…
              </button>
            </div>
            <div className="aws-field">
              <label className="aws-label">Pull through cache</label>
              <button
                type="button"
                className="btn btn-normal"
                disabled
                aria-disabled="true"
                title={TO_IMPLEMENT}
              >
                Configure pull through cache…
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="aws-toolbar" style={{ marginTop: 16 }}>
        <Link className="btn btn-normal" to="/ecr">
          Cancel
        </Link>
        <div className="spacer" />
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void onCreate()}
          data-testid="ecr-create-submit"
        >
          {busy ? 'Creating…' : 'Create repository'}
        </button>
      </div>
    </>
  )
}
