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
  describeRuleGroup,
  listRuleGroups,
  shortArnName,
  type RuleGroup,
  type RuleGroupMetadata,
  type RuleGroupResponse,
} from '../lib/networkFirewall'

function RuleGroupList() {
  const [rows, setRows] = useState<RuleGroupMetadata[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setRows(await listRuleGroups())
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
      title="Network firewall rule groups"
      desc={
        <>
          Rule groups hold the match criteria and actions used by firewall
          policies. Suricata evaluation is not implemented locally (
          <code>docs/network-firewall.md</code>).
        </>
      }
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <DeadButton>Actions ▾</DeadButton>
          <div className="spacer" />
          <DeadButton variant="primary">Create rule group</DeadButton>
        </>
      }
      placeholder="Search rule groups"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="nfw-rule-groups-table">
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
              loadingText="Loading rule groups…"
              title="No rule groups"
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
                    name="selected-rule-group"
                    id={arn}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[name, arn]}>
                      <Link
                        to={`/network-firewall/rule-groups/${encodeURIComponent(arn)}`}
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

function addressDefs(
  addrs: Array<{ AddressDefinition?: string }> | undefined,
): string {
  if (!addrs || addrs.length === 0) return '—'
  return addrs.map((a) => a.AddressDefinition ?? '').filter(Boolean).join(', ')
}

function RuleGroupDetail({ arn }: { arn: string }) {
  const [response, setResponse] = useState<RuleGroupResponse | null>(null)
  const [ruleGroup, setRuleGroup] = useState<RuleGroup | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const out = await describeRuleGroup(arn)
      setResponse(out.response ?? null)
      setRuleGroup(out.ruleGroup ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setResponse(null)
      setRuleGroup(null)
    } finally {
      setLoading(false)
    }
  }, [arn])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const name = response?.RuleGroupName ?? shortArnName(arn)
  const status = response?.RuleGroupStatus
  const type = response?.Type
  const rules =
    ruleGroup?.RulesSource?.StatelessRulesAndCustomActions?.StatelessRules ??
    []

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
              <span>{type ? `${type} rule group` : 'Rule group'}</span>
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
        <Link to="/network-firewall/rule-groups">← Back to rule groups</Link>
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
                  ['Name', response.RuleGroupName ?? name],
                  [
                    'ARN',
                    <Mono key="arn">{response.RuleGroupArn ?? arn}</Mono>,
                  ],
                  ['Type', response.Type ?? '—'],
                  [
                    'Capacity',
                    response.Capacity != null ? String(response.Capacity) : '—',
                  ],
                  ['Description', response.Description ?? '—'],
                ]}
              />
            </>
          )}
        </div>
      </section>
      {ruleGroup ? (
        <section className="aws-card">
          <div className="aws-card-body">
            <h2 className="aws-section-title">Stateless rules</h2>
            <table className="aws-table" data-testid="nfw-rg-rules-table">
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Actions</th>
                  <th>Protocols</th>
                  <th>Sources</th>
                  <th>Destinations</th>
                </tr>
              </thead>
              <tbody>
                {rules.length === 0 ? (
                  <EmptyRow
                    colSpan={5}
                    loading={false}
                    loadingText=""
                    title="No stateless rules (or stateful-only group)"
                  />
                ) : (
                  rules.map((rule) => {
                    const match = rule.RuleDefinition?.MatchAttributes
                    const protocols = (match?.Protocols ?? []).join(', ')
                    return (
                      <tr key={String(rule.Priority)}>
                        <td>{rule.Priority ?? '—'}</td>
                        <td>
                          <Mono>
                            {(rule.RuleDefinition?.Actions ?? []).join(', ') ||
                              '—'}
                          </Mono>
                        </td>
                        <td>{protocols || '—'}</td>
                        <td>
                          <Mono>{addressDefs(match?.Sources)}</Mono>
                        </td>
                        <td>
                          <Mono>{addressDefs(match?.Destinations)}</Mono>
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

export function NetworkFirewallRuleGroupsPage() {
  const { ruleGroupArn } = useParams()
  if (ruleGroupArn) {
    return <RuleGroupDetail arn={decodeURIComponent(ruleGroupArn)} />
  }
  return <RuleGroupList />
}
