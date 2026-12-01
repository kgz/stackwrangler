import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  Kv,
  Mono,
  Notices,
  StatusBadge,
} from '../components/ServiceUi'
import { describeTable, deleteTable, type DynamoDBTableDetail } from '../lib/dynamodb'
import { formatServiceDate } from '../lib/format'

const OVERVIEW_TAB = 'Overview'

export function DynamoDBTableDetailPage() {
  const navigate = useNavigate()
  const { name: rawName } = useParams()
  const name = rawName ? decodeURIComponent(rawName) : ''
  const [detail, setDetail] = useState<DynamoDBTableDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const refresh = useCallback(async () => {
    if (!name) return
    setLoading(true)
    setError(null)
    try {
      setDetail(await describeTable(name))
    } catch (err) {
      setDetail(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [name])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function onDelete() {
    if (!detail) return
    setBusy(true)
    setError(null)
    try {
      await deleteTable(detail.name)
      navigate('/dynamodb')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmDelete(false)
    } finally {
      setBusy(false)
    }
  }

  const title = detail?.name ?? name

  const overviewRows = useMemo((): Array<[string, ReactNode]> => {
    if (!detail) return []
    return [
      ['Table name', detail.name],
      [
        'Status',
        <StatusBadge key="status" status={detail.status} />,
      ],
      ['Partition key', <Mono key="pk">{detail.partitionKey}</Mono>],
      [
        'Sort key',
        detail.sortKey === '—' ? (
          '—'
        ) : (
          <Mono key="sk">{detail.sortKey}</Mono>
        ),
      ],
      ['ARN', <Mono key="arn">{detail.arn}</Mono>],
      ['Capacity mode', detail.capacityMode],
      ['Read capacity units', detail.readCapacityUnits],
      ['Write capacity units', detail.writeCapacityUnits],
      ['Item count', detail.itemCount],
      ['Table size', detail.tableSize],
      ['Created', formatServiceDate(detail.created)],
    ]
  }, [detail])

  return (
    <>
      <p className="aws-desc" style={{ marginBottom: 8 }}>
        <Link to="/dynamodb">Tables</Link>
        {' / '}
        {title}
      </p>
      <DetailHeader
        title={title}
        subtitle={
          <>
            <span>
              {detail ? (
                <StatusBadge status={detail.status} />
              ) : loading ? (
                'Loading…'
              ) : (
                '—'
              )}
            </span>
            <span>{detail?.capacityMode ?? '—'}</span>
            <span>Created {formatServiceDate(detail?.created)}</span>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={busy || !detail}
              onClick={() => setConfirmDelete(true)}
              data-testid="dynamodb-detail-delete"
            >
              Delete
            </button>
          </>
        }
      />
      <Notices error={error} />

      <div className="aws-tabs" role="tablist" style={{ marginTop: 12 }}>
        <button
          type="button"
          role="tab"
          className="aws-tab active"
          aria-selected
          data-testid="dynamodb-tab-overview"
        >
          {OVERVIEW_TAB}
        </button>
        <button
          type="button"
          role="tab"
          className="aws-tab"
          disabled
          aria-disabled="true"
          title={TO_IMPLEMENT}
          data-testid="dynamodb-tab-items"
        >
          Items
        </button>
        <button
          type="button"
          role="tab"
          className="aws-tab"
          disabled
          aria-disabled="true"
          title={TO_IMPLEMENT}
          data-testid="dynamodb-tab-indexes"
        >
          Indexes
        </button>
        <button
          type="button"
          role="tab"
          className="aws-tab"
          disabled
          aria-disabled="true"
          title={TO_IMPLEMENT}
          data-testid="dynamodb-tab-additional"
        >
          Additional info
        </button>
      </div>

      <section className="aws-card" style={{ marginTop: 12 }}>
        <div className="aws-card-body">
          {loading && !detail ? (
            <p className="aws-muted">Loading table…</p>
          ) : detail ? (
            <Kv rows={overviewRows} />
          ) : (
            <p className="aws-muted">Table not found.</p>
          )}
        </div>
      </section>

      {confirmDelete && detail ? (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true">
            <h3>Delete table?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Permanently delete <strong>{detail.name}</strong> and all of its
              items. This cannot be undone.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-normal"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void onDelete()}
                data-testid="dynamodb-detail-delete-confirm"
              >
                {busy ? 'Deleting…' : 'Delete table'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
