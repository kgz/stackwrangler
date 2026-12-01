import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Notices } from '../components/ServiceUi'
import {
  createCustomerManagedKey,
  defaultKeyPolicy,
  normalizeAliasName,
  type KmsTag,
} from '../lib/kms'

type TagDraft = KmsTag & { id: string }

let tagSeq = 0
function newTagDraft(key = '', value = ''): TagDraft {
  tagSeq += 1
  return { id: `tag-${tagSeq}`, key, value }
}

const STEPS = [
  'Configure key',
  'Add labels',
  'Key policy',
  'Review',
] as const

export function KmsCreateKeyPage() {
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [alias, setAlias] = useState('')
  const [description, setDescription] = useState('')
  const [policy, setPolicy] = useState(() => defaultKeyPolicy())
  const [enableRotation, setEnableRotation] = useState(false)
  const [tagKey, setTagKey] = useState('')
  const [tagValue, setTagValue] = useState('')
  const [tags, setTags] = useState<TagDraft[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const aliasPreview = useMemo(
    () => normalizeAliasName(alias) || '—',
    [alias],
  )

  function addTag() {
    const key = tagKey.trim()
    if (!key) return
    setTags((cur) => [...cur, newTagDraft(key, tagValue)])
    setTagKey('')
    setTagValue('')
  }

  function validateStep(): string | null {
    if (step === 1) {
      const name = normalizeAliasName(alias)
      if (!name || name === 'alias/') return 'Alias is required'
    }
    if (step === 2) {
      const trimmed = policy.trim()
      if (!trimmed) return 'Key policy is required'
      try {
        JSON.parse(trimmed)
      } catch {
        return 'Key policy must be valid JSON'
      }
    }
    return null
  }

  function onNext() {
    const err = validateStep()
    if (err) {
      setError(err)
      return
    }
    setError(null)
    setStep((s) => Math.min(s + 1, STEPS.length - 1))
  }

  async function onFinish() {
    const err = validateStep()
    if (err) {
      setError(err)
      return
    }
    const name = normalizeAliasName(alias)
    if (!name || name === 'alias/') {
      setError('Alias is required')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const keyId = await createCustomerManagedKey({
        alias: name,
        description: description.trim() || undefined,
        policy: policy.trim(),
        enableRotation,
        tags: tags.map((t) => ({ key: t.key, value: t.value })),
      })
      navigate(`/kms/keys/${encodeURIComponent(keyId)}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="aws-h1">Create key</h1>
      <p className="aws-desc">
        Create a customer managed key in LocalEmu. Symmetric encrypt/decrypt
        keys map to <code>CreateKey</code>, optional <code>CreateAlias</code>,{' '}
        <code>PutKeyPolicy</code>, and <code>EnableKeyRotation</code>.
      </p>
      <Notices error={error} />

      <ol
        className="aws-steps"
        style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}
        data-testid="kms-create-steps"
      >
        {STEPS.map((label, i) => (
          <li
            key={label}
            style={{
              borderColor:
                i === step ? 'var(--aws-focus)' : 'var(--aws-border)',
              background:
                i === step ? 'var(--aws-selected-bg)' : 'transparent',
            }}
          >
            <strong>{label}</strong>
            <span>
              {i === 0
                ? 'Type, usage, and origin'
                : i === 1
                  ? 'Alias, description, tags'
                  : i === 2
                    ? 'JSON policy document'
                    : 'Confirm and finish'}
            </span>
          </li>
        ))}
      </ol>

      <section className="aws-card" style={{ marginTop: 16 }}>
        <div className="aws-card-body aws-form-stack">
          {step === 0 ? (
            <>
              <div className="aws-form-section">
                <h2 className="aws-section-title">Key type</h2>
                <ul className="aws-radio-list">
                  <li>
                    <label>
                      <input
                        type="radio"
                        name="keyType"
                        value="SYMMETRIC_DEFAULT"
                        checked
                        onChange={() => undefined}
                        data-testid="kms-type-symmetric"
                      />
                      <span>
                        <strong>Symmetric</strong>
                        <span className="sub">
                          Single key material for encrypt and decrypt
                          (SYMMETRIC_DEFAULT).
                        </span>
                      </span>
                    </label>
                  </li>
                  <li>
                    <label>
                      <input
                        type="radio"
                        name="keyType"
                        value="ASYMMETRIC"
                        disabled
                        aria-disabled="true"
                        title="To implement"
                      />
                      <span>
                        <strong>Asymmetric</strong>
                        <span className="sub">
                          Public/private key pair. Not wired in this LocalEmu
                          console cut.
                        </span>
                      </span>
                    </label>
                  </li>
                  <li>
                    <label>
                      <input
                        type="radio"
                        name="keyType"
                        value="HMAC"
                        disabled
                        aria-disabled="true"
                        title="To implement"
                      />
                      <span>
                        <strong>HMAC</strong>
                        <span className="sub">
                          Generate and verify MAC. Not wired in this LocalEmu
                          console cut.
                        </span>
                      </span>
                    </label>
                  </li>
                </ul>
              </div>
              <div className="aws-form-section">
                <h2 className="aws-section-title">Key usage</h2>
                <ul className="aws-radio-list">
                  <li>
                    <label>
                      <input
                        type="radio"
                        name="keyUsage"
                        value="ENCRYPT_DECRYPT"
                        checked
                        onChange={() => undefined}
                      />
                      <span>
                        <strong>Encrypt and decrypt</strong>
                        <span className="sub">
                          Default for symmetric data keys.
                        </span>
                      </span>
                    </label>
                  </li>
                </ul>
              </div>
              <div className="aws-form-section">
                <h2 className="aws-section-title">Advanced options</h2>
                <p className="aws-hint">
                  Key material origin: <strong>KMS</strong> (AWS_KMS). External
                  / custom key store stay To implement.
                </p>
              </div>
            </>
          ) : null}

          {step === 1 ? (
            <>
              <div className="aws-form-section">
                <h2 className="aws-section-title">Alias</h2>
                <div className="aws-field">
                  <label className="aws-label" htmlFor="key-alias">
                    Alias <span className="req">*</span>
                  </label>
                  <div
                    style={{
                      display: 'flex',
                      gap: 8,
                      alignItems: 'center',
                    }}
                  >
                    <span
                      className="aws-mono"
                      style={{ color: 'var(--aws-muted)' }}
                    >
                      alias/
                    </span>
                    <input
                      className="aws-input"
                      id="key-alias"
                      name="alias"
                      type="text"
                      autoComplete="off"
                      placeholder="app-data"
                      value={alias.replace(/^alias\//, '')}
                      onChange={(e) => setAlias(e.target.value)}
                      data-testid="kms-create-alias"
                      style={{ flex: 1 }}
                    />
                  </div>
                  <p className="aws-hint">
                    Required. LocalEmu calls <code>CreateAlias</code> after{' '}
                    <code>CreateKey</code>.
                  </p>
                </div>
                <div className="aws-field">
                  <label className="aws-label" htmlFor="key-description">
                    Description
                  </label>
                  <input
                    className="aws-input"
                    id="key-description"
                    name="description"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    data-testid="kms-create-description"
                  />
                </div>
              </div>
              <div className="aws-form-section">
                <h2 className="aws-section-title">Tags</h2>
                <div
                  className="aws-field"
                  style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
                >
                  <input
                    className="aws-input"
                    placeholder="Key"
                    value={tagKey}
                    onChange={(e) => setTagKey(e.target.value)}
                    data-testid="kms-create-tag-key"
                    style={{ maxWidth: 200 }}
                  />
                  <input
                    className="aws-input"
                    placeholder="Value"
                    value={tagValue}
                    onChange={(e) => setTagValue(e.target.value)}
                    data-testid="kms-create-tag-value"
                    style={{ maxWidth: 200 }}
                  />
                  <button
                    type="button"
                    className="btn btn-normal"
                    onClick={addTag}
                    data-testid="kms-create-add-tag"
                  >
                    Add tag
                  </button>
                </div>
                {tags.length > 0 ? (
                  <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                    {tags.map((t) => (
                      <li key={t.id}>
                        {t.key} = {t.value}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </>
          ) : null}

          {step === 2 ? (
            <div className="aws-form-section">
              <h2 className="aws-section-title">Key policy</h2>
              <p className="aws-desc">
                Starting policy grants the account root <code>kms:*</code>. Edit
                before finish; LocalEmu applies via CreateKey / PutKeyPolicy.
              </p>
              <div className="aws-field">
                <label className="aws-label" htmlFor="key-policy">
                  Policy JSON
                </label>
                <textarea
                  className="aws-input aws-mono"
                  id="key-policy"
                  name="policy"
                  rows={16}
                  spellCheck={false}
                  value={policy}
                  onChange={(e) => setPolicy(e.target.value)}
                  data-testid="kms-create-policy"
                  style={{
                    width: '100%',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    lineHeight: 1.45,
                    resize: 'vertical',
                  }}
                />
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="aws-form-section">
              <h2 className="aws-section-title">Review</h2>
              <dl className="aws-kv" data-testid="kms-create-review">
                <div>
                  <dt>Key type</dt>
                  <dd>Symmetric (SYMMETRIC_DEFAULT)</dd>
                </div>
                <div>
                  <dt>Key usage</dt>
                  <dd>ENCRYPT_DECRYPT</dd>
                </div>
                <div>
                  <dt>Alias</dt>
                  <dd className="aws-mono">{aliasPreview}</dd>
                </div>
                <div>
                  <dt>Description</dt>
                  <dd>{description.trim() || '—'}</dd>
                </div>
                <div>
                  <dt>Tags</dt>
                  <dd>
                    {tags.length
                      ? tags.map((t) => `${t.key}=${t.value}`).join(', ')
                      : '—'}
                  </dd>
                </div>
              </dl>
              <div className="aws-field" style={{ marginTop: 16 }}>
                <label>
                  <input
                    type="checkbox"
                    checked={enableRotation}
                    onChange={(e) => setEnableRotation(e.target.checked)}
                    data-testid="kms-create-rotation"
                  />{' '}
                  Automatically rotate this KMS key every 365 days
                </label>
                <p className="aws-hint">
                  Maps to <code>EnableKeyRotation</code> after create.
                </p>
              </div>
            </div>
          ) : null}

          <div
            className="aws-form-actions"
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              marginTop: 8,
            }}
          >
            <Link className="btn btn-normal" to="/kms">
              Cancel
            </Link>
            <div className="spacer" style={{ flex: 1 }} />
            {step > 0 ? (
              <button
                type="button"
                className="btn btn-normal"
                disabled={busy}
                onClick={() => {
                  setError(null)
                  setStep((s) => Math.max(0, s - 1))
                }}
                data-testid="kms-create-back"
              >
                Previous
              </button>
            ) : null}
            {step < STEPS.length - 1 ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={onNext}
                data-testid="kms-create-next"
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void onFinish()}
                data-testid="kms-create-finish"
              >
                {busy ? 'Creating…' : 'Finish'}
              </button>
            )}
          </div>
        </div>
      </section>
    </>
  )
}
