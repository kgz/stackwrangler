import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  ListCard,
  Mono,
  Notices,
  SelectCell,
  SelectHeader,
  SortHeader,
} from '../components/ServiceUi'
import { formatServiceDate } from '../lib/format'
import {
  listCustomerManagedKeys,
  scheduleCustomerManagedKeyDeletion,
  type CustomerManagedKeyRow,
} from '../lib/kms'

export function KmsKeysPage() {
  const [keys, setKeys] = useState<CustomerManagedKeyRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmSchedule, setConfirmSchedule] = useState(false)
  const [pendingDays, setPendingDays] = useState('7')

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listCustomerManagedKeys()
      setKeys(list)
      setSelected((prev) =>
        prev && list.some((k) => k.keyId === prev) ? prev : null,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return keys
    return keys.filter(
      (k) =>
        k.alias.toLowerCase().includes(q) ||
        k.keyId.toLowerCase().includes(q) ||
        k.status.toLowerCase().includes(q) ||
        k.keySpec.toLowerCase().includes(q) ||
        k.keyUsage.toLowerCase().includes(q),
    )
  }, [keys, filter])

  const selectedKey = useMemo(
    () => keys.find((k) => k.keyId === selected) ?? null,
    [keys, selected],
  )

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  async function onSchedule() {
    if (!selectedKey) return
    const days = Math.floor(Number(pendingDays))
    if (!Number.isFinite(days) || days < 7 || days > 30) {
      setError('Pending window must be between 7 and 30 days')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await scheduleCustomerManagedKeyDeletion(selectedKey.keyId, days)
      setConfirmSchedule(false)
      setSelected(null)
      setNotice(
        `Scheduled deletion for ${selectedKey.alias === '—' ? selectedKey.keyId : selectedKey.alias}`,
      )
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmSchedule(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <ListCard
        title="Customer managed keys"
        desc="Customer managed keys are KMS keys that you create, own, and manage. You control key policies, rotation, and when keys can be used for encrypt and decrypt operations."
        notices={<Notices error={error} toast={notice} />}
        toolbar={
          <>
            <RefreshButton
              onClick={() => void refresh()}
              disabled={busy || loading}
            />
            <button
              type="button"
              className="btn btn-normal"
              disabled={!selectedKey || busy}
              title={selectedKey ? undefined : 'Select a row'}
              onClick={() => {
                setError(null)
                setConfirmSchedule(true)
              }}
              data-testid="kms-schedule-deletion"
            >
              Schedule key deletion
            </button>
            <div className="spacer" />
            <Link className="btn btn-primary" to="/kms/create">
              Create key
            </Link>
          </>
        }
        placeholder="Filter keys by alias or key ID"
        filter={filter}
        onFilter={setFilter}
      >
        <table className="aws-table" data-testid="kms-keys-table">
          <thead>
            <tr>
              <SelectHeader />
              <SortHeader>Alias</SortHeader>
              <SortHeader>Key ID</SortHeader>
              <SortHeader>Status</SortHeader>
              <SortHeader>Key spec</SortHeader>
              <SortHeader>Key usage</SortHeader>
              <SortHeader>Creation date</SortHeader>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <EmptyRow
                colSpan={7}
                loading={loading}
                loadingText="Loading customer managed keys…"
                title="No customer managed keys"
                text="You do not have any customer managed keys in this region."
              />
            ) : (
              filtered.map((k) => {
                const isSelected = selected === k.keyId
                const aliasLabel = k.alias === '—' ? k.keyId : k.alias
                return (
                  <tr
                    key={k.keyId}
                    className={`selectable${isSelected ? ' selected' : ''}`}
                    onClick={() => toggle(k.keyId)}
                  >
                    <SelectCell
                      name="selected-kms-key"
                      id={k.keyId}
                      selected={isSelected}
                      onToggle={toggle}
                    />
                    <td>
                      <ResourceLabel
                        ids={[aliasLabel, k.keyId]}
                        detail={isSelected}
                      >
                        <Link
                          to={`/kms/keys/${encodeURIComponent(k.keyId)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {aliasLabel}
                        </Link>
                      </ResourceLabel>
                    </td>
                    <td>
                      <Mono>{k.keyId}</Mono>
                    </td>
                    <td>{k.status}</td>
                    <td>{k.keySpec}</td>
                    <td>{k.keyUsage}</td>
                    <td>{formatServiceDate(k.creationDate)}</td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListCard>

      {confirmSchedule && selectedKey ? (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            data-testid="kms-schedule-modal"
          >
            <h3>Schedule key deletion?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Schedule deletion for{' '}
              <strong>
                {selectedKey.alias === '—'
                  ? selectedKey.keyId
                  : selectedKey.alias}
              </strong>
              . Pending window is 7–30 days.
            </p>
            <div className="aws-field">
              <label className="aws-label" htmlFor="kms-list-pending-days">
                Waiting period (days)
              </label>
              <input
                className="aws-input"
                id="kms-list-pending-days"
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
