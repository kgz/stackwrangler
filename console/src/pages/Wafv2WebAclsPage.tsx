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
  formatWafScope,
  listWebAcls,
  type Wafv2Scope,
  type WebAclRow,
} from '../lib/wafv2'

const SCOPE: Wafv2Scope = 'REGIONAL'

export function Wafv2WebAclsPage() {
  const [acls, setAcls] = useState<WebAclRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listWebAcls(SCOPE)
      setAcls(list)
      setSelected((prev) =>
        prev && list.some((a) => a.id === prev) ? prev : null,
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
    if (!q) return acls
    return acls.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.arn.toLowerCase().includes(q),
    )
  }, [acls, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  const selectionTitle = selected ? 'To implement' : 'Select a row'

  return (
    <ListCard
      title="Web ACLs"
      desc="A web ACL protects a set of AWS resources. Rules in the ACL allow, block, or count web requests. Local stackwrangler is control-plane only — rule evaluation is not real edge WAF."
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <button
            type="button"
            className="btn btn-normal"
            disabled
            aria-disabled="true"
            title={selectionTitle}
            data-testid="wafv2-delete"
          >
            Delete
          </button>
          <div className="spacer" />
          <DeadButton variant="primary">Create web ACL</DeadButton>
        </>
      }
      placeholder="Filter Web ACLs by name or description"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="wafv2-web-acls-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Name</SortHeader>
            <SortHeader>Description</SortHeader>
            <FilterHeader>Scope</FilterHeader>
            <FilterHeader>Id</FilterHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={5}
              loading={loading}
              loadingText="Loading Web ACLs…"
              title="No Web ACLs"
              text="You do not have any regional Web ACLs in this region."
            />
          ) : (
            filtered.map((a) => {
              const isSelected = selected === a.id
              const detailTo = `/wafv2/web-acls/${encodeURIComponent(a.name)}/${encodeURIComponent(a.id)}`
              return (
                <tr
                  key={a.id}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(a.id)}
                >
                  <SelectCell
                    name="selected-wafv2-web-acl"
                    id={a.id}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[a.name, a.arn]} detail={isSelected}>
                      <Link
                        to={detailTo}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {a.name}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>{a.description}</td>
                  <td>{formatWafScope(a.scope)}</td>
                  <td>{a.id}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
