import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  Kv,
  Mono,
  Notices,
} from '../components/ServiceUi'
import {
  formatRemediation,
  getPolicy,
  type FmsPolicyDetail,
} from '../lib/fms'

type DetailTab = 'overview' | 'settings'

const LIVE_TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['overview', 'Overview'],
  ['settings', 'Policy settings'],
]

const DEAD_TABS: string[] = ['Accounts', 'Tags']

export function FmsPolicyDetailPage() {
  const { policyId: rawId } = useParams()
  const policyId = rawId ? decodeURIComponent(rawId) : ''
  const [detail, setDetail] = useState<FmsPolicyDetail | null>(null)
  const [tab, setTab] = useState<DetailTab>('overview')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!policyId) return
    setLoading(true)
    setError(null)
    try {
      setDetail(await getPolicy(policyId))
    } catch (err) {
      setDetail(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [policyId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const title = detail?.policyName ?? policyId

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          detail ? (
            <>
              <span>{detail.policyStatus}</span>
              <span>
                <Mono>{detail.policyArn}</Mono>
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
              data-testid="fms-detail-edit"
            >
              Edit
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid="fms-detail-delete"
            >
              Delete
            </button>
          </>
        }
      />

      <p className="aws-desc">
        <Link to="/fms" data-testid="fms-back-list">
          ← Security policies
        </Link>
      </p>

      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist" data-testid="fms-detail-tabs">
          {LIVE_TABS.map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              className={`aws-tab${tab === tabId ? ' active' : ''}`}
              aria-current={tab === tabId ? 'page' : undefined}
              onClick={() => setTab(tabId)}
              data-testid={`fms-tab-${tabId}`}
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
            <p className="aws-desc">Loading security policy…</p>
          ) : null}

          {tab === 'overview' && detail ? (
            <>
              <h2 className="aws-section-title">Policy details</h2>
              <Kv
                rows={[
                  ['Policy name', detail.policyName],
                  ['Policy ID', <Mono key="id">{detail.policyId}</Mono>],
                  ['Policy ARN', <Mono key="arn">{detail.policyArn}</Mono>],
                  ['Policy type', detail.securityServiceType],
                  ['Resource type', detail.resourceType],
                  [
                    'Remediation',
                    formatRemediation(detail.remediationEnabled),
                  ],
                  ['Status', detail.policyStatus],
                ]}
              />
            </>
          ) : null}

          {tab === 'settings' && detail ? (
            <>
              <h2 className="aws-section-title">Policy settings</h2>
              <p className="aws-desc">
                Security service policy data as stored by LocalEmu PutPolicy.
                Org push to member accounts is not implemented.
              </p>
              <Kv
                rows={[
                  ['Security service type', detail.securityServiceType],
                  [
                    'Managed service data',
                    <Mono key="msd">{detail.managedServiceData}</Mono>,
                  ],
                  [
                    'Exclude resource tags',
                    detail.excludeResourceTags ? 'true' : 'false',
                  ],
                  [
                    'Policy update token',
                    <Mono key="token">{detail.policyUpdateToken}</Mono>,
                  ],
                ]}
              />
            </>
          ) : null}
        </div>
      </section>
    </>
  )
}
