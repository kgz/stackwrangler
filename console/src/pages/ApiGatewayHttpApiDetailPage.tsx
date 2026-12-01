import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { DeadButton, RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  EmptyRow,
  Kv,
  Mono,
  Notices,
} from '../components/ServiceUi'
import { formatServiceDate } from '../lib/format'
import {
  browserInvokeUrl,
  createHttpRoute,
  deleteHttpApi,
  getHttpApiDetail,
  type HttpApiDetail,
} from '../lib/apigw'

type DetailTab =
  | 'overview'
  | 'routes'
  | 'integrations'
  | 'stages'
  | 'invoke'

const TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['overview', 'Overview'],
  ['routes', 'Routes'],
  ['integrations', 'Integrations'],
  ['stages', 'Stages'],
  ['invoke', 'Invoke URL'],
]

const STUB_TABS: ReadonlyArray<readonly [string, string]> = [
  ['settings', 'Settings'],
]

export function ApiGatewayHttpApiDetailPage() {
  const { apiId: rawId } = useParams()
  const apiId = rawId ? decodeURIComponent(rawId) : ''
  const navigate = useNavigate()
  const [detail, setDetail] = useState<HttpApiDetail | null>(null)
  const [tab, setTab] = useState<DetailTab>('overview')
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [probe, setProbe] = useState<string | null>(null)
  const [showCreateRoute, setShowCreateRoute] = useState(false)
  const [routeKey, setRouteKey] = useState('GET /health')
  const [integrationId, setIntegrationId] = useState('')

  const refresh = useCallback(async () => {
    if (!apiId) return
    setLoading(true)
    setError(null)
    try {
      const next = await getHttpApiDetail(apiId)
      setDetail(next)
      setIntegrationId((prev) => {
        if (prev && next.integrations.some((i) => i.IntegrationId === prev)) {
          return prev
        }
        return next.integrations[0]?.IntegrationId ?? ''
      })
    } catch (err) {
      setDetail(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [apiId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const api = detail?.api
  const title = api?.Name ?? apiId
  const defaultStage =
    detail?.stages.find((s) => s.StageName === '$default')?.StageName ??
    detail?.stages[0]?.StageName ??
    '$default'
  const invokeUrl = apiId ? browserInvokeUrl(apiId, defaultStage) : ''

  async function onDelete() {
    if (!apiId) return
    if (!window.confirm(`Delete HTTP API ${title}?`)) return
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      await deleteHttpApi(apiId)
      navigate('/apigateway')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function onProbe() {
    if (!invokeUrl) return
    setBusy(true)
    setProbe(null)
    setError(null)
    try {
      const res = await fetch(invokeUrl, { method: 'GET' })
      const text = await res.text()
      setProbe(`HTTP ${res.status}\n${text}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function onCreateRoute() {
    const key = routeKey.trim()
    if (!key) {
      setError('Route key is required')
      return
    }
    if (!integrationId) {
      setError('Integration is required')
      return
    }
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      await createHttpRoute({ apiId, routeKey: key, integrationId })
      setShowCreateRoute(false)
      setToast(`Created route ${key}`)
      setTab('routes')
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          <>
            <span>HTTP</span>
            {api?.CreatedDate ? (
              <span>Created {formatServiceDate(api.CreatedDate)}</span>
            ) : null}
          </>
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={busy || !apiId}
              data-testid="http-api-delete"
              onClick={() => void onDelete()}
            >
              Delete
            </button>
            <DeadButton>Actions ▾</DeadButton>
          </>
        }
      />
      <p className="aws-desc">
        <Link to="/apigateway">← HTTP APIs</Link>
      </p>
      <Notices error={error} toast={toast} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`aws-tab${tab === id ? ' active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              data-testid={`http-api-tab-${id}`}
            >
              {label}
            </button>
          ))}
          {STUB_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="aws-tab"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid={`http-api-tab-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="aws-card-body">
          {loading && !detail ? <p className="aws-desc">Loading…</p> : null}

          {tab === 'overview' && detail ? (
            <>
              <h2 className="aws-section-title">API details</h2>
              <Kv
                rows={[
                  ['Name', api?.Name ?? '—'],
                  ['API ID', <Mono key="id">{apiId}</Mono>],
                  ['Protocol', api?.ProtocolType ?? 'HTTP'],
                  [
                    'API endpoint',
                    <Mono key="ep">
                      {api?.ApiEndpoint || browserInvokeUrl(apiId)}
                    </Mono>,
                  ],
                  ['Description', api?.Description || '—'],
                  ['Created', formatServiceDate(api?.CreatedDate)],
                ]}
              />
            </>
          ) : null}

          {tab === 'routes' ? (
            <>
              <div className="aws-toolbar" style={{ marginBottom: 12 }}>
                <h2 className="aws-section-title" style={{ margin: 0, flex: 1 }}>
                  Routes
                </h2>
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled={busy || (detail?.integrations.length ?? 0) === 0}
                  title={
                    (detail?.integrations.length ?? 0) === 0
                      ? 'Create an integration first'
                      : undefined
                  }
                  data-testid="http-api-create-route"
                  onClick={() => setShowCreateRoute((v) => !v)}
                >
                  Create route
                </button>
              </div>
              {showCreateRoute ? (
                <div
                  className="aws-card"
                  style={{ marginBottom: 16 }}
                  data-testid="http-api-create-route-panel"
                >
                  <div className="aws-card-body">
                    <label className="field">
                      Route key
                      <input
                        value={routeKey}
                        onChange={(e) => setRouteKey(e.target.value)}
                        placeholder="GET /path"
                        data-testid="http-api-route-key"
                      />
                    </label>
                    <label className="field">
                      Integration
                      <select
                        value={integrationId}
                        onChange={(e) => setIntegrationId(e.target.value)}
                        data-testid="http-api-route-integration"
                      >
                        {(detail?.integrations ?? []).map((i) => (
                          <option
                            key={i.IntegrationId}
                            value={i.IntegrationId ?? ''}
                          >
                            {i.IntegrationId} · {i.IntegrationType ?? '—'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="aws-toolbar">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() => void onCreateRoute()}
                      >
                        Create
                      </button>
                      <button
                        type="button"
                        className="btn btn-normal"
                        disabled={busy}
                        onClick={() => setShowCreateRoute(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
              <table className="aws-table" data-testid="http-api-routes-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="th-inner">Route key</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Target</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Route ID</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(detail?.routes.length ?? 0) === 0 ? (
                    <EmptyRow
                      colSpan={3}
                      loading={loading}
                      loadingText="Loading routes…"
                      title="No routes"
                      text="Smoke-created routes appear here after Create HTTP API → Lambda."
                    />
                  ) : (
                    detail?.routes.map((r) => (
                      <tr key={r.RouteId ?? r.RouteKey}>
                        <td>
                          <Mono>{r.RouteKey ?? '—'}</Mono>
                        </td>
                        <td>
                          <Mono>{r.Target ?? '—'}</Mono>
                        </td>
                        <td>
                          <Mono>{r.RouteId ?? '—'}</Mono>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </>
          ) : null}

          {tab === 'integrations' ? (
            <>
              <h2 className="aws-section-title">Integrations</h2>
              <table
                className="aws-table"
                data-testid="http-api-integrations-table"
              >
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="th-inner">Integration ID</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Type</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">URI</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(detail?.integrations.length ?? 0) === 0 ? (
                    <EmptyRow
                      colSpan={3}
                      loading={loading}
                      loadingText="Loading integrations…"
                      title="No integrations"
                      text="Integrations appear when routes target Lambda or HTTP."
                    />
                  ) : (
                    detail?.integrations.map((i) => (
                      <tr key={i.IntegrationId}>
                        <td>
                          <Mono>{i.IntegrationId ?? '—'}</Mono>
                        </td>
                        <td>{i.IntegrationType ?? '—'}</td>
                        <td>
                          <Mono>{i.IntegrationUri ?? '—'}</Mono>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </>
          ) : null}

          {tab === 'stages' ? (
            <>
              <h2 className="aws-section-title">Stages</h2>
              <table className="aws-table" data-testid="http-api-stages-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="th-inner">Stage</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Auto-deploy</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Invoke URL</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(detail?.stages.length ?? 0) === 0 ? (
                    <EmptyRow
                      colSpan={3}
                      loading={loading}
                      loadingText="Loading stages…"
                      title="No stages"
                      text="Create HTTP API → Lambda creates $default with auto-deploy."
                    />
                  ) : (
                    detail?.stages.map((s) => {
                      const name = s.StageName ?? '—'
                      const url =
                        name !== '—' ? browserInvokeUrl(apiId, name) : '—'
                      return (
                        <tr key={name}>
                          <td>
                            <Mono>{name}</Mono>
                          </td>
                          <td>{s.AutoDeploy ? 'Yes' : 'No'}</td>
                          <td>
                            <Mono>{url}</Mono>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </>
          ) : null}

          {tab === 'invoke' ? (
            <>
              <h2 className="aws-section-title">Invoke URL</h2>
              <p className="aws-desc">
                LocalEmu execute-api-v2 edge for stage{' '}
                <Mono>{defaultStage}</Mono>.
              </p>
              <Kv
                rows={[
                  [defaultStage, <Mono key="url">{invokeUrl}</Mono>],
                ]}
              />
              <div className="aws-toolbar" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled={busy || !invokeUrl}
                  data-testid="http-api-probe"
                  onClick={() => void onProbe()}
                >
                  GET invoke URL
                </button>
              </div>
              {probe ? (
                <pre className="lab-detail" data-testid="http-api-probe-result">
                  {probe}
                </pre>
              ) : null}
            </>
          ) : null}
        </div>
      </section>
    </>
  )
}
