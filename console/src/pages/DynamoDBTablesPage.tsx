import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  ListCard,
  Mono,
  Notices,
  PlainHeader,
  SelectCell,
  SelectHeader,
  SortHeader,
  StatusBadge,
} from '../components/ServiceUi'
import {
  deleteTable,
  listTables,
  type DynamoDBTableRow,
} from '../lib/dynamodb'

export function DynamoDBTablesPage() {
  const [tables, setTables] = useState<DynamoDBTableRow[]>([])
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
      const list = await listTables()
      setTables(list)
      setSelected((prev) =>
        prev && list.some((t) => t.name === prev) ? prev : null,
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
    if (!q) return tables
    return tables.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q) ||
        t.partitionKey.toLowerCase().includes(q) ||
        t.sortKey.toLowerCase().includes(q) ||
        t.indexes.toLowerCase().includes(q) ||
        t.capacityMode.toLowerCase().includes(q),
    )
  }, [tables, filter])

  const selectedTable = useMemo(
    () => tables.find((t) => t.name === selected) ?? null,
    [tables, selected],
  )

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  async function onDelete() {
    if (!selectedTable) return
    setBusy(true)
    setError(null)
    try {
      await deleteTable(selectedTable.name)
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

  return (
    <>
      <ListCard
        title="Tables"
        desc="Amazon DynamoDB is a fully managed NoSQL key-value and document database that delivers single-digit millisecond performance at any scale."
        notices={<Notices error={error} />}
        toolbar={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={!selectedTable || busy}
              title={selectedTable ? undefined : 'Select a row'}
              onClick={() => setConfirmDelete(true)}
              data-testid="dynamodb-delete"
            >
              Delete
            </button>
            <div className="spacer" />
            <Link
              className="btn btn-primary"
              to="/dynamodb/create"
              data-testid="dynamodb-create"
            >
              Create table
            </Link>
          </>
        }
        placeholder="Filter tables by name"
        filter={filter}
        onFilter={setFilter}
      >
        <table className="aws-table" data-testid="dynamodb-tables-table">
          <thead>
            <tr>
              <SelectHeader />
              <SortHeader>Name</SortHeader>
              <PlainHeader>Status</PlainHeader>
              <PlainHeader>Partition key</PlainHeader>
              <PlainHeader>Sort key</PlainHeader>
              <PlainHeader>Indexes</PlainHeader>
              <PlainHeader>Capacity mode</PlainHeader>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <EmptyRow
                colSpan={7}
                loading={loading}
                loadingText="Loading tables…"
                title="No tables"
                text="You do not have any tables in this region."
              />
            ) : (
              filtered.map((t) => {
                const isSelected = selected === t.name
                return (
                  <tr
                    key={t.name}
                    className={`selectable${isSelected ? ' selected' : ''}`}
                    onClick={() => toggle(t.name)}
                  >
                    <SelectCell
                      name="selected-dynamodb-table"
                      id={t.name}
                      selected={isSelected}
                      onToggle={toggle}
                    />
                    <td>
                      <ResourceLabel ids={[t.name]} detail={isSelected}>
                        <Link
                          to={`/dynamodb/tables/${encodeURIComponent(t.name)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {t.name}
                        </Link>
                      </ResourceLabel>
                    </td>
                    <td>
                      <StatusBadge status={t.status} />
                    </td>
                    <td>
                      <Mono>{t.partitionKey}</Mono>
                    </td>
                    <td>
                      {t.sortKey === '—' ? '—' : <Mono>{t.sortKey}</Mono>}
                    </td>
                    <td>{t.indexes}</td>
                    <td>{t.capacityMode}</td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListCard>

      {confirmDelete && selectedTable ? (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true">
            <h3>Delete table?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Permanently delete <strong>{selectedTable.name}</strong> and all
              of its items. This cannot be undone.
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
                data-testid="dynamodb-delete-confirm"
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
