import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { DeadButton, RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  FilterHeader,
  Kv,
  Mono,
  Notices,
  SortHeader,
} from '../components/ServiceUi'
import {
  describeParameterGroup,
  isDefaultParameterGroup,
  listParameters,
  parameterGroupKindLabel,
  type Parameter,
  type ParameterGroupKind,
  type ParameterGroupRow,
} from '../lib/rds'

function parseKind(raw: string | undefined): ParameterGroupKind | null {
  if (raw === 'db' || raw === 'cluster') return raw
  return null
}

export function RdsParameterGroupDetailPage() {
  const params = useParams()
  const kind = parseKind(params.kind)
  const name = params.name ? decodeURIComponent(params.name) : ''
  const [group, setGroup] = useState<ParameterGroupRow | null>(null)
  const [parameters, setParameters] = useState<Parameter[]>([])
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!kind || !name) return
    setLoading(true)
    setError(null)
    try {
      const [meta, paramsList] = await Promise.all([
        describeParameterGroup(kind, name),
        listParameters(kind, name),
      ])
      setGroup(meta)
      setParameters(paramsList)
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
    if (!q) return parameters
    return parameters.filter((p) => {
      const nameMatch = (p.ParameterName ?? '').toLowerCase().includes(q)
      const valueMatch = (p.ParameterValue ?? '').toLowerCase().includes(q)
      const sourceMatch = (p.Source ?? '').toLowerCase().includes(q)
      return nameMatch || valueMatch || sourceMatch
    })
  }, [parameters, filter])

  if (!kind || !name) {
    return <p className="aws-desc">Missing parameter group.</p>
  }

  const title = group?.name || name
  const readOnly = isDefaultParameterGroup(name)
  const editTo = `/rds/parameter-groups/${kind}/${encodeURIComponent(name)}/edit`

  return (
    <>
      <div className="aws-toolbar">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 className="aws-h1" style={{ margin: 0 }}>
            <ResourceLabel ids={[title, group?.arn]} detail>
              {title}
            </ResourceLabel>
          </h1>
          <div className="aws-subtitle-row">
            <span>{parameterGroupKindLabel(kind)}</span>
            <span>Family · {group?.family || '—'}</span>
          </div>
        </div>
        <RefreshButton onClick={() => void refresh()} />
        {readOnly ? (
          <button
            type="button"
            className="btn btn-normal"
            disabled
            aria-disabled="true"
            title="Default parameter groups cannot be edited"
          >
            Edit
          </button>
        ) : (
          <Link className="btn btn-normal" to={editTo}>
            Edit
          </Link>
        )}
        <DeadButton>Copy</DeadButton>
        <DeadButton>Actions ▾</DeadButton>
      </div>

      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-card-body">
          <h2 className="aws-section-title">Summary</h2>
          {loading && !group ? (
            <p className="aws-desc">Loading…</p>
          ) : (
            <Kv
              rows={[
                ['Name', <Mono key="name">{title}</Mono>],
                ['Description', group?.description || '—'],
                ['Family', group?.family || '—'],
                ['Type', parameterGroupKindLabel(kind)],
                ['ARN', <Mono key="arn">{group?.arn || '—'}</Mono>],
              ]}
            />
          )}
          <p className="aws-hint" style={{ marginTop: 12 }}>
            LocalEmu returns user-modified parameters with <code>Source=user</code>{' '}
            (#710). Engine-default catalogs may be sparse compared with real AWS.
          </p>
        </div>
      </section>

      <section className="aws-card" style={{ marginTop: 16 }}>
        <div className="aws-card-body">
          <div className="aws-toolbar" style={{ marginBottom: 12 }}>
            <h2 className="aws-section-title" style={{ margin: 0, flex: 1 }}>
              Parameters
            </h2>
            {readOnly ? (
              <button
                type="button"
                className="btn btn-normal"
                disabled
                aria-disabled="true"
                title="Default parameter groups cannot be edited"
              >
                Edit parameters
              </button>
            ) : (
              <Link className="btn btn-normal" to={editTo}>
                Edit parameters
              </Link>
            )}
          </div>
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
            <table className="aws-table" data-testid="rds-parameters-table">
              <thead>
                <tr>
                  <SortHeader>Name</SortHeader>
                  <FilterHeader>Value</FilterHeader>
                  <FilterHeader>Allowed values</FilterHeader>
                  <FilterHeader>Source</FilterHeader>
                  <FilterHeader>Apply type</FilterHeader>
                  <FilterHeader>Data type</FilterHeader>
                  <FilterHeader>Modifiable</FilterHeader>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <EmptyRow
                    colSpan={7}
                    loading={loading}
                    loadingText="Loading parameters…"
                    title="No parameters"
                    text="LocalEmu may only list user-modified parameters until engine defaults are seeded."
                  />
                ) : (
                  filtered.map((p, idx) => (
                    <tr key={p.ParameterName ?? `param-${idx}`}>
                      <td>
                        <Mono>{p.ParameterName ?? '—'}</Mono>
                      </td>
                      <td>{p.ParameterValue ?? ''}</td>
                      <td>{p.AllowedValues ?? '—'}</td>
                      <td>{p.Source ?? '—'}</td>
                      <td>{p.ApplyType ?? '—'}</td>
                      <td>{p.DataType ?? '—'}</td>
                      <td>
                        {p.IsModifiable === undefined
                          ? '—'
                          : p.IsModifiable
                            ? 'true'
                            : 'false'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  )
}
