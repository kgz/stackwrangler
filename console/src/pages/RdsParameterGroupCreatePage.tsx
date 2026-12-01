import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Notices } from '../components/ServiceUi'
import {
  createParameterGroup,
  type ParameterGroupKind,
} from '../lib/rds'

const FAMILIES: Record<ParameterGroupKind, string[]> = {
  db: ['mysql8.0', 'postgres16'],
  cluster: ['aurora-mysql8.0'],
}

export function RdsParameterGroupCreatePage() {
  const navigate = useNavigate()
  const [kind, setKind] = useState<ParameterGroupKind>('db')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [family, setFamily] = useState('mysql8.0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function pickKind(next: ParameterGroupKind) {
    setKind(next)
    const first = FAMILIES[next][0]
    if (first) setFamily(first)
  }

  async function onCreate() {
    const trimmedName = name.trim()
    const trimmedDesc = description.trim()
    if (!trimmedName) {
      setError('Parameter group name is required')
      return
    }
    if (!trimmedDesc) {
      setError('Description is required')
      return
    }
    if (!family) {
      setError('Parameter group family is required')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createParameterGroup({
        kind,
        name: trimmedName,
        family,
        description: trimmedDesc,
      })
      navigate(
        `/rds/parameter-groups/${kind}/${encodeURIComponent(trimmedName)}`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const families = FAMILIES[kind]

  return (
    <>
      <h1 className="aws-h1">Create parameter group</h1>
      <p className="aws-desc">
        Create a custom DB or cluster parameter group in LocalEmu. After create,
        edit parameters to override engine defaults.
      </p>
      <Notices error={error} />

      <section className="aws-card aws-card-flush">
        <div className="aws-card-body aws-form-stack">
          <div className="aws-form-section">
            <h2 className="aws-section-title">Parameter group details</h2>
            <div className="aws-field">
              <label className="aws-label" htmlFor="pg-type">
                Parameter group type <span className="req" aria-hidden="true">*</span>
              </label>
              <select
                className="aws-select"
                id="pg-type"
                value={kind}
                data-testid="rds-pg-create-type"
                style={{ maxWidth: 480, width: '100%' }}
                onChange={(e) => {
                  const next = e.target.value
                  if (next === 'db' || next === 'cluster') pickKind(next)
                }}
              >
                <option value="db">DB parameter group</option>
                <option value="cluster">DB cluster parameter group</option>
              </select>
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="pg-name">
                Parameter group name <span className="req" aria-hidden="true">*</span>
              </label>
              <input
                className="aws-input"
                id="pg-name"
                type="text"
                autoComplete="off"
                placeholder="my-parameter-group"
                value={name}
                data-testid="rds-pg-create-name"
                onChange={(e) => setName(e.target.value)}
              />
              <p className="aws-hint">
                1–255 characters. Letters, numbers, hyphens, and periods.
              </p>
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="pg-desc">
                Description <span className="req" aria-hidden="true">*</span>
              </label>
              <input
                className="aws-input"
                id="pg-desc"
                type="text"
                autoComplete="off"
                value={description}
                data-testid="rds-pg-create-desc"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="aws-field">
              <label className="aws-label" htmlFor="pg-family">
                Parameter group family{' '}
                <span className="req" aria-hidden="true">*</span>
              </label>
              <select
                className="aws-select"
                id="pg-family"
                value={family}
                data-testid="rds-pg-create-family"
                style={{ maxWidth: 480, width: '100%' }}
                onChange={(e) => setFamily(e.target.value)}
              >
                {families.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <p className="aws-hint">
                Must match the engine family of instances or clusters that will
                use this group.
              </p>
            </div>
          </div>

          <div className="aws-toolbar">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              data-testid="rds-pg-create-submit"
              onClick={() => void onCreate()}
            >
              Create
            </button>
            <Link className="btn btn-normal" to="/rds/parameter-groups">
              Cancel
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}
