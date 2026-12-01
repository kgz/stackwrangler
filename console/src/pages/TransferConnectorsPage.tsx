import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  FilterHeader,
  ListCard,
  Mono,
  Notices,
  SelectCell,
  SelectHeader,
  SortHeader,
  StatusBadge,
  titleCase,
} from '../components/ServiceUi'
import {
  deleteConnector,
  listConnectors,
  type ConnectorRow,
} from '../lib/transfer-connectors'

function roleLabel(arn: string): string {
  if (!arn) return '—'
  const name = arn.split('/').pop()
  return name || arn
}

export function TransferConnectorsPage() {
  const [connectors, setConnectors] = useState<ConnectorRow[]>([])
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listConnectors()
      setConnectors(rows)
      setSelected((prev) =>
        prev && rows.some((r) => r.connectorId === prev) ? prev : null,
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
    if (!q) return connectors
    return connectors.filter((c) =>
      [c.connectorId, c.url, c.accessRole, c.userSecretId, c.arn]
        .join(' ')
        .toLowerCase()
        .includes(q),
    )
  }, [connectors, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  async function onDelete() {
    if (!selected) return
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      await deleteConnector(selected)
      setToast(`Deleted ${selected}`)
      setSelected(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ListCard
      title="Connectors"
      desc={
        <>
          Transfer Family connectors send objects from S3 to a remote SFTP host.
          Control plane via LocalEmu; see <code>docs/transfer.md</code>.
        </>
      }
      notices={<Notices error={error} toast={toast} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <button
            type="button"
            className="btn btn-normal"
            disabled={!selected || busy}
            title={selected ? undefined : 'Select a row'}
            onClick={() => void onDelete()}
            data-testid="transfer-connector-delete"
          >
            Delete
          </button>
          <div className="spacer" />
          <Link
            className="btn btn-primary"
            to="/transfer/connectors/create"
            data-testid="transfer-connector-create"
          >
            Create connector
          </Link>
        </>
      }
      placeholder="Search connectors"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="transfer-connectors-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Connector ID</SortHeader>
            <FilterHeader>URL</FilterHeader>
            <FilterHeader>Access role</FilterHeader>
            <FilterHeader>User secret id</FilterHeader>
            <SortHeader>Trusted host keys</SortHeader>
            <FilterHeader>Status</FilterHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={7}
              loading={loading}
              loadingText="Loading connectors…"
              title="No connectors"
              text="Create one here or with aws transfer create-connector"
            />
          ) : (
            filtered.map((c) => {
              const id = c.connectorId
              const isSelected = selected === id
              return (
                <tr
                  key={id}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(id)}
                >
                  <SelectCell
                    name="selected-connector"
                    id={id}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[id, c.arn]}>
                      <Link
                        to={`/transfer/connectors/${encodeURIComponent(id)}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {id}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>
                    <Mono>{c.url || '—'}</Mono>
                  </td>
                  <td title={c.accessRole}>
                    <Mono>{roleLabel(c.accessRole)}</Mono>
                  </td>
                  <td>
                    <Mono>{c.userSecretId || '—'}</Mono>
                  </td>
                  <td>{c.trustedHostKeys.length}</td>
                  <td>
                    {c.status ? (
                      <StatusBadge
                        status={c.status}
                        label={titleCase(c.status)}
                      />
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
