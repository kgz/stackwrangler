import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SecretListEntry } from '@aws-sdk/client-secrets-manager'
import { ResourceLabel } from '../components/ResourceLabel'
import { DeadButton, RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  FilterHeader,
  ListCard,
  Notices,
  SelectCell,
  SelectHeader,
  SortHeader,
} from '../components/ServiceUi'
import { formatServiceDate } from '../lib/format'
import { deleteSecret, listSecrets } from '../lib/secrets'

export function SecretsPage() {
  const [secrets, setSecrets] = useState<SecretListEntry[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listSecrets()
      setSecrets(list)
      setSelected((prev) =>
        prev && list.some((s) => (s.ARN ?? s.Name) === prev) ? prev : null,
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
    if (!q) return secrets
    return secrets.filter(
      (s) =>
        (s.Name ?? '').toLowerCase().includes(q) ||
        (s.Description ?? '').toLowerCase().includes(q) ||
        (s.ARN ?? '').toLowerCase().includes(q),
    )
  }, [secrets, filter])

  const selectedSecret = useMemo(
    () =>
      secrets.find((s) => (s.ARN ?? s.Name) === selected) ?? null,
    [secrets, selected],
  )

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
    setConfirmDelete(false)
  }

  async function onDelete() {
    if (!selectedSecret) return
    const secretId = selectedSecret.ARN ?? selectedSecret.Name
    if (!secretId) return
    setBusy(true)
    setError(null)
    try {
      await deleteSecret(secretId)
      setConfirmDelete(false)
      setSelected(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmDelete(false)
    } finally {
      setBusy(false)
    }
  }

  const selectedName =
    selectedSecret?.Name ?? selectedSecret?.ARN ?? 'this secret'

  return (
    <>
      <ListCard
        title="Secrets"
        desc="Secrets Manager helps you manage, retrieve, and rotate database credentials, application credentials, OAuth tokens, API keys, and other secrets throughout their lifecycles."
        notices={<Notices error={error} />}
        toolbar={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={!selectedSecret || busy}
              title={selectedSecret ? undefined : 'Select a row'}
              onClick={() => setConfirmDelete(true)}
              data-testid="secrets-delete"
            >
              Delete
            </button>
            <DeadButton>Rotate</DeadButton>
            <div className="spacer" />
            <Link className="btn btn-primary" to="/secretsmanager/store">
              Store a new secret
            </Link>
          </>
        }
        placeholder="Filter secrets"
        filter={filter}
        onFilter={setFilter}
      >
        <table className="aws-table" data-testid="secrets-table">
          <thead>
            <tr>
              <SelectHeader />
              <SortHeader>Name</SortHeader>
              <FilterHeader>Description</FilterHeader>
              <FilterHeader>Last retrieved</FilterHeader>
              <SortHeader>Created on</SortHeader>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <EmptyRow
                colSpan={5}
                loading={loading}
                loadingText="Loading secrets…"
                title="No secrets"
                text="You do not have any secrets in this region."
              />
            ) : (
              filtered.map((s) => {
                const arn = s.ARN ?? ''
                const name = s.Name ?? arn
                const id = arn || name
                const isSelected = selected === id
                return (
                  <tr
                    key={id}
                    className={`selectable${isSelected ? ' selected' : ''}`}
                    onClick={() => toggle(id)}
                  >
                    <SelectCell
                      name="selected-secret"
                      id={id}
                      selected={isSelected}
                      onToggle={toggle}
                    />
                    <td>
                      <ResourceLabel ids={[name, arn]} detail={isSelected}>
                        <Link
                          to={`/secretsmanager/secrets/${encodeURIComponent(name)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {name}
                        </Link>
                      </ResourceLabel>
                    </td>
                    <td>{s.Description?.trim() ? s.Description : '—'}</td>
                    <td>{formatServiceDate(s.LastAccessedDate)}</td>
                    <td>{formatServiceDate(s.CreatedDate)}</td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListCard>

      {confirmDelete && selectedSecret ? (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true">
            <h3>Delete secret?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Permanently delete <strong>{selectedName}</strong>. LocalEmu
              force-deletes without a recovery window (
              <code className="aws-mono">ForceDeleteWithoutRecovery</code>).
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
                data-testid="secrets-confirm-delete"
              >
                {busy ? 'Deleting…' : 'Delete secret'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
