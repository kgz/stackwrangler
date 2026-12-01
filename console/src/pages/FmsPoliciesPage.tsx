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
  formatRemediation,
  listPolicies,
  type FmsPolicyRow,
} from '../lib/fms'

export function FmsPoliciesPage() {
  const [policies, setPolicies] = useState<FmsPolicyRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listPolicies()
      setPolicies(list)
      setSelected((prev) =>
        prev && list.some((p) => p.policyId === prev) ? prev : null,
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
    if (!q) return policies
    return policies.filter(
      (p) =>
        p.policyName.toLowerCase().includes(q) ||
        p.policyId.toLowerCase().includes(q) ||
        p.securityServiceType.toLowerCase().includes(q) ||
        p.resourceType.toLowerCase().includes(q) ||
        p.policyArn.toLowerCase().includes(q),
    )
  }, [policies, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  const selectionTitle = selected ? 'To implement' : 'Select a row'

  return (
    <ListCard
      title="Security policies"
      desc="Firewall Manager security policies define protections to apply across accounts. Local stackwrangler stores Put/Get/List/Delete policy state only — org enforcement and account fan-out are not real."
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
            data-testid="fms-delete"
          >
            Delete
          </button>
          <div className="spacer" />
          <DeadButton variant="primary">Create policy</DeadButton>
        </>
      }
      placeholder="Filter policies by name or type"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="fms-policies-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Policy name</SortHeader>
            <FilterHeader>Policy type</FilterHeader>
            <FilterHeader>Resource type</FilterHeader>
            <FilterHeader>Remediation</FilterHeader>
            <FilterHeader>Status</FilterHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={6}
              loading={loading}
              loadingText="Loading security policies…"
              title="No security policies"
              text="You do not have any Firewall Manager policies in this region."
            />
          ) : (
            filtered.map((p) => {
              const isSelected = selected === p.policyId
              const detailTo = `/fms/policies/${encodeURIComponent(p.policyId)}`
              return (
                <tr
                  key={p.policyId}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(p.policyId)}
                >
                  <SelectCell
                    name="selected-fms-policy"
                    id={p.policyId}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel
                      ids={[p.policyName, p.policyArn]}
                      detail={isSelected}
                    >
                      <Link
                        to={detailTo}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {p.policyName}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>{p.securityServiceType}</td>
                  <td>{p.resourceType}</td>
                  <td>{formatRemediation(p.remediationEnabled)}</td>
                  <td>{p.policyStatus}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
