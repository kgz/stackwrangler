import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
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
import {
  deleteParameterGroup,
  listParameterGroups,
  parameterGroupKindLabel,
  type ParameterGroupKind,
  type ParameterGroupRow,
} from '../lib/rds'

function detailPath(row: ParameterGroupRow): string {
  return `/rds/parameter-groups/${row.kind}/${encodeURIComponent(row.name)}`
}

function selectionKey(kind: ParameterGroupKind, name: string): string {
  return `${kind}:${name}`
}

export function RdsParameterGroupsPage() {
  const [rows, setRows] = useState<ParameterGroupRow[]>([])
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
      const list = await listParameterGroups()
      setRows(list)
      setSelected((prev) =>
        prev && list.some((r) => selectionKey(r.kind, r.name) === prev)
          ? prev
          : null,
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
    if (!q) return rows
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.family.toLowerCase().includes(q) ||
        parameterGroupKindLabel(r.kind).toLowerCase().includes(q),
    )
  }, [rows, filter])

  function toggle(key: string) {
    setSelected((cur) => (cur === key ? null : key))
  }

  async function onDelete() {
    if (!selected) return
    const sep = selected.indexOf(':')
    if (sep < 0) return
    const kind = selected.slice(0, sep)
    const name = selected.slice(sep + 1)
    if (kind !== 'db' && kind !== 'cluster') return
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      await deleteParameterGroup(kind, name)
      setToast(`Deleted ${name}`)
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
      title="Parameter groups"
      desc={
        <>
          Parameter groups define engine configuration for DB instances and
          Aurora clusters. LocalEmu lists custom groups from the API; user
          overrides return <code>Source=user</code>.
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
          >
            Delete
          </button>
          <DeadButton>Actions ▾</DeadButton>
          <div className="spacer" />
          <Link className="btn btn-primary" to="/rds/parameter-groups/create">
            Create parameter group
          </Link>
        </>
      }
      placeholder="Filter parameter groups"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="rds-parameter-groups-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Name</SortHeader>
            <FilterHeader>Description</FilterHeader>
            <FilterHeader>Family</FilterHeader>
            <FilterHeader>Type</FilterHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={5}
              loading={loading}
              loadingText="Loading parameter groups…"
              title="No parameter groups"
              text="Create a parameter group to customize engine settings for LocalEmu databases."
            />
          ) : (
            filtered.map((r) => {
              const key = selectionKey(r.kind, r.name)
              const isSelected = selected === key
              return (
                <tr
                  key={key}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(key)}
                >
                  <SelectCell
                    name="selected-rds-pg"
                    id={key}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[r.name, r.arn]} detail={isSelected}>
                      <Link to={detailPath(r)} onClick={(e) => e.stopPropagation()}>
                        {r.name}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>{r.description || '—'}</td>
                  <td>{r.family || '—'}</td>
                  <td>{parameterGroupKindLabel(r.kind)}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
