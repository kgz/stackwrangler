import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  EmptyRow,
  Kv,
  Mono,
  Notices,
  PlainHeader,
} from '../components/ServiceUi'
import { config } from '../lib/config'
import {
  formatWafScope,
  getWebAcl,
  listAssociatedResources,
  type Wafv2Scope,
  type WebAclDetail,
} from '../lib/wafv2'

type DetailTab = 'overview' | 'rules' | 'associated'

const SCOPE: Wafv2Scope = 'REGIONAL'

const LIVE_TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['overview', 'Overview'],
  ['rules', 'Rules'],
  ['associated', 'Associated AWS resources'],
]

const DEAD_TABS: string[] = ['Logging and metrics', 'Tags']

export function Wafv2WebAclDetailPage() {
  const { name: rawName, id: rawId } = useParams()
  const name = rawName ? decodeURIComponent(rawName) : ''
  const id = rawId ? decodeURIComponent(rawId) : ''
  const [detail, setDetail] = useState<WebAclDetail | null>(null)
  const [resources, setResources] = useState<string[]>([])
  const [tab, setTab] = useState<DetailTab>('overview')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!name || !id) return
    setLoading(true)
    setError(null)
    try {
      const acl = await getWebAcl(name, id, SCOPE)
      setDetail(acl)
      try {
        setResources(await listAssociatedResources(acl.arn))
      } catch {
        setResources([])
      }
    } catch (err) {
      setDetail(null)
      setResources([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [name, id])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const title = detail?.name ?? name

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          detail ? (
            <>
              <span>{formatWafScope(detail.scope)}</span>
              <span>
                <Mono>{detail.arn}</Mono>
              </span>
            </>
          ) : undefined
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid="wafv2-detail-associate"
            >
              Associate
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid="wafv2-detail-delete"
            >
              Delete
            </button>
          </>
        }
      />

      <p className="aws-desc">
        <Link to="/wafv2" data-testid="wafv2-back-list">
          ← Web ACLs
        </Link>
      </p>

      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist" data-testid="wafv2-detail-tabs">
          {LIVE_TABS.map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              className={`aws-tab${tab === tabId ? ' active' : ''}`}
              aria-current={tab === tabId ? 'page' : undefined}
              onClick={() => setTab(tabId)}
              data-testid={`wafv2-tab-${tabId}`}
            >
              {label}
            </button>
          ))}
          {DEAD_TABS.map((label) => (
            <button
              key={label}
              type="button"
              className="aws-tab"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="aws-card-body">
          {loading && !detail ? (
            <p className="aws-desc">Loading Web ACL…</p>
          ) : null}

          {tab === 'overview' && detail ? (
            <>
              <h2 className="aws-section-title">Web ACL details</h2>
              <Kv
                rows={[
                  ['Name', detail.name],
                  ['Description', detail.description],
                  ['ARN', <Mono key="arn">{detail.arn}</Mono>],
                  ['Id', <Mono key="id">{detail.id}</Mono>],
                  ['Scope', formatWafScope(detail.scope)],
                  ['Default action', detail.defaultAction],
                  ['Capacity', detail.capacity],
                  ['CloudWatch metric', detail.metricName],
                  ['Region', config.region],
                ]}
              />
            </>
          ) : null}

          {tab === 'rules' && detail ? (
            <>
              <h2 className="aws-section-title">Rules</h2>
              <p className="aws-desc">
                Rule statements are stored on the control plane. LocalEmu does
                not evaluate them on the request path.
              </p>
              <table className="aws-table" data-testid="wafv2-rules-table">
                <thead>
                  <tr>
                    <PlainHeader>Priority</PlainHeader>
                    <PlainHeader>Name</PlainHeader>
                    <PlainHeader>Type</PlainHeader>
                    <PlainHeader>Action</PlainHeader>
                  </tr>
                </thead>
                <tbody>
                  {detail.rules.length === 0 ? (
                    <EmptyRow
                      colSpan={4}
                      loading={false}
                      loadingText=""
                      title="No rules"
                      text="This Web ACL has no rules."
                    />
                  ) : (
                    detail.rules.map((rule) => (
                      <tr key={`${rule.priority}-${rule.name}`}>
                        <td>{rule.priority}</td>
                        <td>{rule.name}</td>
                        <td>{rule.type}</td>
                        <td>{rule.action}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </>
          ) : null}

          {tab === 'associated' && detail ? (
            <>
              <h2 className="aws-section-title">Associated AWS resources</h2>
              <p className="aws-desc">
                Resources this Web ACL is associated with (for example API
                Gateway stages).
              </p>
              <div className="aws-toolbar" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled
                  aria-disabled="true"
                  title={TO_IMPLEMENT}
                  data-testid="wafv2-disassociate"
                >
                  Disassociate
                </button>
                <div className="spacer" />
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled
                  aria-disabled="true"
                  title={TO_IMPLEMENT}
                  data-testid="wafv2-add-association"
                >
                  Add association
                </button>
              </div>
              <table
                className="aws-table"
                data-testid="wafv2-associated-table"
              >
                <thead>
                  <tr>
                    <PlainHeader>Resource ARN</PlainHeader>
                  </tr>
                </thead>
                <tbody>
                  {resources.length === 0 ? (
                    <EmptyRow
                      colSpan={1}
                      loading={false}
                      loadingText=""
                      title="No associated resources"
                      text="This Web ACL is not associated with any resources."
                    />
                  ) : (
                    resources.map((arn) => (
                      <tr key={arn}>
                        <td>
                          <Mono>{arn}</Mono>
                        </td>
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
