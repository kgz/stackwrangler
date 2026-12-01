import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Notices } from '../components/ServiceUi'
import {
  isDefaultParameterGroup,
  listParameters,
  modifyParameterGroup,
  type ApplyMethod,
  type Parameter,
  type ParameterGroupKind,
} from '../lib/rds'

type EditRow = {
  name: string
  value: string
  applyMethod: ApplyMethod
  applyType: string
  source: string
  originalValue: string
  originalApplyMethod: ApplyMethod
}

function parseKind(raw: string | undefined): ParameterGroupKind | null {
  if (raw === 'db' || raw === 'cluster') return raw
  return null
}

function defaultApplyMethod(p: Parameter): ApplyMethod {
  if (p.ApplyMethod === 'immediate' || p.ApplyMethod === 'pending-reboot') {
    return p.ApplyMethod
  }
  if ((p.ApplyType ?? '').toLowerCase() === 'static') return 'pending-reboot'
  return 'immediate'
}

function toEditRow(p: Parameter): EditRow | null {
  const name = p.ParameterName
  if (!name) return null
  if (p.IsModifiable === false) return null
  const applyMethod = defaultApplyMethod(p)
  return {
    name,
    value: p.ParameterValue ?? '',
    applyMethod,
    applyType: p.ApplyType ?? '—',
    source: p.Source ?? '—',
    originalValue: p.ParameterValue ?? '',
    originalApplyMethod: applyMethod,
  }
}

export function RdsParameterGroupEditPage() {
  const params = useParams()
  const navigate = useNavigate()
  const kind = parseKind(params.kind)
  const name = params.name ? decodeURIComponent(params.name) : ''
  const [rows, setRows] = useState<EditRow[]>([])
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const detailPath =
    kind && name
      ? `/rds/parameter-groups/${kind}/${encodeURIComponent(name)}`
      : '/rds/parameter-groups'

  const refresh = useCallback(async () => {
    if (!kind || !name) return
    setLoading(true)
    setError(null)
    try {
      const paramsList = await listParameters(kind, name)
      setRows(
        paramsList
          .map(toEditRow)
          .filter((r): r is EditRow => r !== null),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [kind, name])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => r.name.toLowerCase().includes(q))
  }, [rows, filter])

  function updateRow(paramName: string, patch: Partial<EditRow>) {
    setRows((cur) =>
      cur.map((r) => (r.name === paramName ? { ...r, ...patch } : r)),
    )
  }

  async function onSave() {
    if (!kind || !name) return
    const changed = rows.filter(
      (r) =>
        r.value !== r.originalValue ||
        r.applyMethod !== r.originalApplyMethod,
    )
    if (changed.length === 0) {
      navigate(detailPath)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await modifyParameterGroup(
        kind,
        name,
        changed.map((r) => ({
          name: r.name,
          value: r.value,
          applyMethod: r.applyMethod,
        })),
      )
      navigate(detailPath)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!kind || !name) {
    return <p className="aws-desc">Missing parameter group.</p>
  }

  if (isDefaultParameterGroup(name)) {
    return (
      <>
        <h1 className="aws-h1">Edit parameters</h1>
        <p className="aws-desc">
          Default parameter group <code>{name}</code> cannot be modified.
        </p>
        <Link className="btn btn-normal" to={detailPath}>
          Back
        </Link>
      </>
    )
  }

  return (
    <>
      <h1 className="aws-h1">Edit parameters</h1>
      <p className="aws-desc">
        Modify values in <code>{name}</code>. Static changes need a reboot on
        associated instances.
      </p>
      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-card-body">
          <div className="aws-table-tools">
            <label className="aws-find">
              <span aria-hidden="true">⌕</span>
              <input
                type="search"
                placeholder="Filter parameters"
                aria-label="Filter parameters"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
          </div>
          <div className="aws-table-wrap">
            <table
              className="aws-table"
              data-testid="rds-edit-parameters-table"
            >
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Value</th>
                  <th scope="col">Apply method</th>
                  <th scope="col">Apply type</th>
                  <th scope="col">Source</th>
                </tr>
              </thead>
              <tbody>
                {loading && filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5}>Loading parameters…</td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      No modifiable parameters. Modify via API first, or this
                      LocalEmu group only has engine defaults.
                    </td>
                  </tr>
                ) : (
                  filtered.map((r) => (
                    <tr key={r.name}>
                      <td>
                        <code className="aws-mono">{r.name}</code>
                      </td>
                      <td>
                        <input
                          className="aws-input"
                          type="text"
                          value={r.value}
                          aria-label={`Value for ${r.name}`}
                          data-testid={`rds-param-value-${r.name}`}
                          style={{ maxWidth: 280 }}
                          onChange={(e) =>
                            updateRow(r.name, { value: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        <select
                          className="aws-select"
                          aria-label={`Apply method for ${r.name}`}
                          value={r.applyMethod}
                          style={{ maxWidth: 180 }}
                          onChange={(e) => {
                            const next = e.target.value
                            if (
                              next === 'immediate' ||
                              next === 'pending-reboot'
                            ) {
                              updateRow(r.name, { applyMethod: next })
                            }
                          }}
                        >
                          <option value="immediate">immediate</option>
                          <option value="pending-reboot">pending-reboot</option>
                        </select>
                      </td>
                      <td>{r.applyType}</td>
                      <td>{r.source}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="aws-toolbar" style={{ marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || loading}
              data-testid="rds-param-save"
              onClick={() => void onSave()}
            >
              Save changes
            </button>
            <Link className="btn btn-normal" to={detailPath}>
              Cancel
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}
