import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { DeadButton, RefreshButton } from '../components/S3Ui'
import {
  DetailHeader,
  EmptyRow,
  FilterHeader,
  Kv,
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
  describeFirewallPolicy,
  listFirewallPolicies,
  shortArnName,
  type FirewallPolicy,
  type FirewallPolicyMetadata,
  type FirewallPolicyResponse,
} from '../lib/networkFirewall'

function PolicyList() {
  const [rows, setRows] = useState<FirewallPolicyMetadata[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setRows(await listFirewallPolicies())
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
        (r.Name ?? '').toLowerCase().includes(q) ||
        (r.Arn ?? '').toLowerCase().includes(q),
    )
  }, [rows, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  return (
    <ListCard
      title="Firewall policies"
      desc={
        <>
          A firewall policy defines the stateless and stateful rule groups and
          default actions for traffic evaluation.
        </>
      }
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <DeadButton>Actions ▾</DeadButton>
          <div className="spacer" />
          <DeadButton variant="primary">Create firewall policy</DeadButton>
        </>
      }
      placeholder="Search firewall policies"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="nfw-policies-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Name</SortHeader>
            <FilterHeader>ARN</FilterHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={3}
              loading={loading}
              loadingText="Loading firewall policies…"
              title="No firewall policies"
            />
          ) : (
            filtered.map((row) => {
              const arn = row.Arn ?? ''
              const name = row.Name ?? shortArnName(arn)
              const isSelected = selected === arn
              return (
                <tr
                  key={arn || name}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(arn)}
                >
                  <SelectCell
                    name="selected-policy"
                    id={arn}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[name, arn]}>
                      <Link
                        to={`/network-firewall/policies/${encodeURIComponent(arn)}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {name || '—'}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>
                    <Mono>{arn || '—'}</Mono>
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

function PolicyDetail({ arn }: { arn: string }) {
  const [response, setResponse] = useState<FirewallPolicyResponse | null>(null)
  const [policy, setPolicy] = useState<FirewallPolicy | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const out = await describeFirewallPolicy(arn)
      setResponse(out.response ?? null)
      setPolicy(out.policy ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setResponse(null)
      setPolicy(null)
    } finally {
      setLoading(false)
    }
  }, [arn])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const name = response?.FirewallPolicyName ?? shortArnName(arn)
  const status = response?.FirewallPolicyStatus
  const statelessRefs = policy?.StatelessRuleGroupReferences ?? []

  return (
    <>
      <DetailHeader
        title={name}
        subtitle={
          response ? (
            <>
              {status ? (
                <StatusBadge status={status} label={titleCase(status)} />
              ) : null}
              <span>Firewall policy</span>
            </>
          ) : null
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <DeadButton>Actions ▾</DeadButton>
          </>
        }
      />
      <p style={{ margin: '0 0 16px' }}>
        <Link to="/network-firewall/policies">← Back to firewall policies</Link>
      </p>
      <Notices error={error} />
      <section className="aws-card">
        <div className="aws-card-body">
          {loading || !response ? (
            <p className="aws-desc">Loading…</p>
          ) : (
            <>
              <h2 className="aws-section-title">Overview</h2>
              <Kv
                rows={[
                  ['Name', response.FirewallPolicyName ?? name],
                  [
                    'ARN',
                    <Mono key="arn">
                      {response.FirewallPolicyArn ?? arn}
                    </Mono>,
                  ],
                  ['Description', response.Description ?? '—'],
                  [
                    'Stateless default actions',
                    (policy?.StatelessDefaultActions ?? []).join(', ') || '—',
                  ],
                  [
                    'Stateless fragment default actions',
                    (policy?.StatelessFragmentDefaultActions ?? []).join(
                      ', ',
                    ) || '—',
                  ],
                ]}
              />
            </>
          )}
        </div>
      </section>
      {policy ? (
        <section className="aws-card">
          <div className="aws-card-body">
            <h2 className="aws-section-title">Stateless rule groups</h2>
            <table
              className="aws-table"
              data-testid="nfw-policy-stateless-table"
            >
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Rule group</th>
                  <th>ARN</th>
                </tr>
              </thead>
              <tbody>
                {statelessRefs.length === 0 ? (
                  <EmptyRow
                    colSpan={3}
                    loading={false}
                    loadingText=""
                    title="No stateless rule group references"
                  />
                ) : (
                  statelessRefs.map((ref) => {
                    const refArn = ref.ResourceArn ?? ''
                    return (
                      <tr key={`${ref.Priority ?? ''}:${refArn}`}>
                        <td>{ref.Priority ?? '—'}</td>
                        <td>
                          {refArn ? (
                            <Link
                              to={`/network-firewall/rule-groups/${encodeURIComponent(refArn)}`}
                            >
                              {shortArnName(refArn)}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <Mono>{refArn || '—'}</Mono>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  )
}

export function NetworkFirewallPoliciesPage() {
  const { policyArn } = useParams()
  if (policyArn) {
    return <PolicyDetail arn={decodeURIComponent(policyArn)} />
  }
  return <PolicyList />
}
