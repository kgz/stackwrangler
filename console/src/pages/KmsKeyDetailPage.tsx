import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { Link, useParams } from 'react-router-dom'
import { RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  Kv,
  Mono,
  Notices,
  StatusBadge,
  TabBar,
} from '../components/ServiceUi'
import { formatServiceDate } from '../lib/format'
import {
  describeCustomerManagedKey,
  scheduleCustomerManagedKeyDeletion,
  type KmsKeyDetail,
} from '../lib/kms'

type DetailTab = 'overview' | 'policy' | 'rotation' | 'aliases'

const TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['overview', 'Overview'],
  ['policy', 'Key policy'],
  ['rotation', 'Key rotation'],
  ['aliases', 'Aliases'],
]

export function KmsKeyDetailPage() {
  const { keyId: rawKeyId } = useParams()
  const keyId = rawKeyId ? decodeURIComponent(rawKeyId) : ''
  const [detail, setDetail] = useState<KmsKeyDetail | null>(null)
  const [tab, setTab] = useState<DetailTab>('overview')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmSchedule, setConfirmSchedule] = useState(false)
  const [pendingDays, setPendingDays] = useState('7')

  const refresh = useCallback(async () => {
    if (!keyId) return
    setLoading(true)
    setError(null)
    try {
      setDetail(await describeCustomerManagedKey(keyId))
    } catch (err) {
      setDetail(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [keyId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const title = useMemo(() => {
    if (!detail) return keyId || 'Key'
    if (detail.aliases.length > 0) return detail.aliases[0]!.aliasName
    return detail.keyId
  }, [detail, keyId])

  async function onSchedule() {
    if (!detail) return
    const days = Math.floor(Number(pendingDays))
    if (!Number.isFinite(days) || days < 7 || days > 30) {
      setError('Pending window must be between 7 and 30 days')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await scheduleCustomerManagedKeyDeletion(detail.keyId, days)
      setConfirmSchedule(false)
      setNotice(`Scheduled deletion for ${detail.keyId} in ${days} days`)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmSchedule(false)
    } finally {
      setBusy(false)
    }
  }

  const overviewRows = useMemo((): Array<[string, ReactNode]> => {
    if (!detail) return []
    return [
      [
        'Alias',
        detail.aliases.length
          ? detail.aliases.map((a) => a.aliasName).join(', ')
          : '—',
      ],
      ['Key ID', <Mono key="id">{detail.keyId}</Mono>],
      ['ARN', <Mono key="arn">{detail.arn || '—'}</Mono>],
      [
        'Description',
        detail.description.trim() ? detail.description : '—',
      ],
      ['Key type', 'Symmetric'],
      ['Key spec', detail.keySpec],
      ['Key usage', detail.keyUsage],
      ['Origin', detail.origin],
      ['Creation date', formatServiceDate(detail.creationDate)],
      [
        'Deletion date',
        detail.deletionDate
          ? formatServiceDate(detail.deletionDate)
          : '—',
      ],
    ]
  }, [detail])

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          detail ? (
            <>
              <StatusBadge status={detail.status} label={detail.status} />
              <span className="aws-mono">{detail.keyId}</span>
              <span>Created {formatServiceDate(detail.creationDate)}</span>
            </>
          ) : undefined
        }
        actions={
          <>
            <RefreshButton
              onClick={() => void refresh()}
              disabled={busy || loading}
            />
            <button
              type="button"
              className="btn btn-normal"
              disabled={busy || !detail || detail.status === 'Pending deletion'}
              onClick={() => {
                setError(null)
                setConfirmSchedule(true)
              }}
              data-testid="kms-detail-schedule"
            >
              Schedule key deletion
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
            >
              Disable
            </button>
          </>
        }
      />

      <Notices error={error} toast={notice} />

      <section className="aws-card">
        <TabBar tabs={TABS} active={tab} onChange={(id) => setTab(id)} />
        <div className="aws-card-body">
          {loading ? <p className="aws-desc">Loading…</p> : null}

          {!loading && tab === 'overview' && detail ? (
            <>
              <h2 className="aws-section-title">General configuration</h2>
              <Kv rows={overviewRows} />
            </>
          ) : null}

          {!loading && tab === 'policy' && detail ? (
            <>
              <h2 className="aws-section-title">Key policy</h2>
              <p className="aws-desc">
                LocalEmu <code>GetKeyPolicy</code> (default). Edit stays
                console-next.
              </p>
              <pre
                className="aws-mono"
                data-testid="kms-detail-policy"
                style={{
                  margin: 0,
                  padding: 12,
                  border: '1px solid var(--aws-border)',
                  borderRadius: 8,
                  background: 'var(--aws-panel)',
                  overflow: 'auto',
                  fontSize: 12,
                  lineHeight: 1.45,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {detail.policy.trim() || '—'}
              </pre>
              <div className="aws-toolbar" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled
                  aria-disabled="true"
                  title={TO_IMPLEMENT}
                >
                  Edit
                </button>
              </div>
            </>
          ) : null}

          {!loading && tab === 'rotation' && detail ? (
            <>
              <h2 className="aws-section-title">Key rotation</h2>
              <Kv
                rows={[
                  [
                    'Automatic key rotation',
                    detail.rotationEnabled ? 'Enabled' : 'Disabled',
                  ],
                  ['Rotation period', '365 days'],
                  [
                    'Next rotation',
                    detail.nextRotationDate
                      ? formatServiceDate(detail.nextRotationDate)
                      : '—',
                  ],
                ]}
              />
              <div className="aws-toolbar" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled
                  aria-disabled="true"
                  title={TO_IMPLEMENT}
                >
                  Edit
                </button>
              </div>
            </>
          ) : null}

          {!loading && tab === 'aliases' && detail ? (
            <>
              <h2 className="aws-section-title">Aliases</h2>
              <div className="aws-table-wrap">
                <table className="aws-table" data-testid="kms-aliases-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="th-inner">Alias name</span>
                      </th>
                      <th scope="col">
                        <span className="th-inner">Alias ARN</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.aliases.length === 0 ? (
                      <tr>
                        <td colSpan={2}>No aliases</td>
                      </tr>
                    ) : (
                      detail.aliases.map((a) => (
                        <tr key={a.aliasName}>
                          <td>{a.aliasName}</td>
                          <td>
                            <Mono>{a.aliasArn || '—'}</Mono>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="aws-toolbar" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-normal"
                  disabled
                  aria-disabled="true"
                  title={TO_IMPLEMENT}
                >
                  Create alias
                </button>
              </div>
            </>
          ) : null}
        </div>
      </section>

      <p className="aws-desc" style={{ marginTop: 16 }}>
        <Link to="/kms">Customer managed keys</Link>
      </p>

      {confirmSchedule && detail ? (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            data-testid="kms-schedule-modal"
          >
            <h3>Schedule key deletion?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Schedule deletion for <strong>{title}</strong>. Pending window is
              7–30 days (LocalEmu <code>ScheduleKeyDeletion</code>).
            </p>
            <div className="aws-field">
              <label className="aws-label" htmlFor="kms-pending-days">
                Waiting period (days)
              </label>
              <input
                className="aws-input"
                id="kms-pending-days"
                type="number"
                min={7}
                max={30}
                value={pendingDays}
                onChange={(e) => setPendingDays(e.target.value)}
                data-testid="kms-pending-days"
                style={{ maxWidth: 120 }}
              />
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-normal"
                disabled={busy}
                onClick={() => setConfirmSchedule(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void onSchedule()}
                data-testid="kms-confirm-schedule"
              >
                {busy ? 'Scheduling…' : 'Schedule deletion'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
