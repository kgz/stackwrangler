import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { DeadButton, RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  EmptyRow,
  Kv,
  Mono,
  Notices,
  StatusBadge,
} from '../components/ServiceUi'
import {
  describeEventBus,
  listRulesOnBus,
  type EventBridgeBusDetail,
  type EventBridgeRuleRow,
} from '../lib/events'

type DetailTab = 'details' | 'rules'

const TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['details', 'Details'],
  ['rules', 'Rules'],
]

const STUB_TABS: ReadonlyArray<readonly [string, string]> = [
  ['permissions', 'Permissions'],
  ['archives', 'Archives'],
  ['schemas', 'Schema discovery'],
  ['tags', 'Tags'],
]

export function EventBridgeBusDetailPage() {
  const { name: rawName } = useParams()
  const name = rawName ? decodeURIComponent(rawName) : ''
  const [detail, setDetail] = useState<EventBridgeBusDetail | null>(null)
  const [rules, setRules] = useState<EventBridgeRuleRow[]>([])
  const [tab, setTab] = useState<DetailTab>('details')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!name) return
    setLoading(true)
    setError(null)
    try {
      const bus = await describeEventBus(name)
      setDetail(bus)
      try {
        setRules(await listRulesOnBus(bus.name))
      } catch {
        setRules([])
      }
    } catch (err) {
      setDetail(null)
      setRules([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [name])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const title = detail?.name ?? name

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          <>
            <span>{detail?.type ?? '—'}</span>
            {detail?.arn ? (
              <span>
                <Mono>{detail.arn}</Mono>
              </span>
            ) : null}
          </>
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <DeadButton>Delete</DeadButton>
          </>
        }
      />
      <p className="aws-desc">
        <Link to="/events/buses">← Event buses</Link>
      </p>
      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`aws-tab${tab === id ? ' active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              data-testid={`events-bus-tab-${id}`}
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
              data-testid={`events-bus-tab-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="aws-card-body">
          {loading && !detail ? <p className="aws-desc">Loading…</p> : null}

          {tab === 'details' && detail ? (
            <>
              <h2 className="aws-section-title">Event bus details</h2>
              <Kv
                rows={[
                  ['Name', detail.name],
                  ['ARN', <Mono key="arn">{detail.arn}</Mono>],
                  ['Type', detail.type],
                  ['Description', detail.description],
                ]}
              />
            </>
          ) : null}

          {tab === 'rules' ? (
            <>
              <h2 className="aws-section-title">Rules</h2>
              <p className="aws-desc">
                Rules on this bus from LocalEmu <code>ListRules</code>.
              </p>
              <div className="aws-toolbar" style={{ marginBottom: 12 }}>
                <div className="spacer" />
                <Link
                  className="btn btn-primary"
                  to="/events/create"
                  data-testid="events-bus-create-rule"
                >
                  Create rule
                </Link>
              </div>
              <table className="aws-table" data-testid="events-bus-rules-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="th-inner">Name</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Status</span>
                    </th>
                    <th scope="col">
                      <span className="th-inner">Type</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rules.length === 0 ? (
                    <EmptyRow
                      colSpan={3}
                      loading={loading}
                      loadingText="Loading rules…"
                      title="No rules"
                      text="This event bus has no rules."
                    />
                  ) : (
                    rules.map((r) => (
                      <tr key={r.arn || r.name}>
                        <td>
                          <Link
                            to={`/events/rules/${encodeURIComponent(r.name)}?bus=${encodeURIComponent(r.eventBusName)}`}
                          >
                            {r.name}
                          </Link>
                        </td>
                        <td>
                          <StatusBadge status={r.status} label={r.status} />
                        </td>
                        <td>{r.type}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </>
          ) : null}
        </div>
      </section>
    </>
  )
}
