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
  describeFirewall,
  listFirewalls,
  shortArnName,
  type Firewall,
  type FirewallMetadata,
  type FirewallStatus,
} from '../lib/networkFirewall'

function FirewallList() {
  const [rows, setRows] = useState<FirewallMetadata[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setRows(await listFirewalls())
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
        (r.FirewallName ?? '').toLowerCase().includes(q) ||
        (r.FirewallArn ?? '').toLowerCase().includes(q),
    )
  }, [rows, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  return (
    <ListCard
      title="Firewalls"
      desc={
        <>
          A firewall connects a firewall policy to the VPC subnets where you
          want to filter traffic. LocalEmu is control-plane only — packets are
          not filtered (<code>docs/network-firewall.md</code>).
        </>
      }
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <DeadButton>Actions ▾</DeadButton>
          <div className="spacer" />
          <DeadButton variant="primary">Create firewall</DeadButton>
        </>
      }
      placeholder="Search firewalls"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="nfw-firewalls-table">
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
              loadingText="Loading firewalls…"
              title="No firewalls"
            />
          ) : (
            filtered.map((row) => {
              const name = row.FirewallName ?? ''
              const isSelected = selected === name
              return (
                <tr
                  key={row.FirewallArn ?? name}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(name)}
                >
                  <SelectCell
                    name="selected-firewall"
                    id={name}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[name, row.FirewallArn ?? '']}>
                      <Link
                        to={`/network-firewall/firewalls/${encodeURIComponent(name)}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {name || '—'}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>
                    <Mono>{row.FirewallArn ?? '—'}</Mono>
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

function FirewallDetail({ name }: { name: string }) {
  const [fw, setFw] = useState<Firewall | null>(null)
  const [fwStatus, setFwStatus] = useState<FirewallStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const out = await describeFirewall(name)
      setFw(out?.firewall ?? null)
      setFwStatus(out?.status ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setFw(null)
      setFwStatus(null)
    } finally {
      setLoading(false)
    }
  }, [name])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const status = fwStatus?.Status
  const policyArn = fw?.FirewallPolicyArn
  const policyName = shortArnName(policyArn)
  const mappings = fw?.SubnetMappings ?? []

  return (
    <>
      <DetailHeader
        title={name}
        subtitle={
          fw ? (
            <>
              {status ? (
                <StatusBadge status={status} label={titleCase(status)} />
              ) : null}
              <span>Firewall</span>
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
        <Link to="/network-firewall/firewalls">← Back to firewalls</Link>
      </p>
      <Notices error={error} />
      <section className="aws-card">
        <div className="aws-card-body">
          {loading || !fw ? (
            <p className="aws-desc">Loading…</p>
          ) : (
            <>
              <h2 className="aws-section-title">Overview</h2>
              <Kv
                rows={[
                  ['Name', fw.FirewallName ?? name],
                  [
                    'ARN',
                    <Mono key="arn">{fw.FirewallArn ?? '—'}</Mono>,
                  ],
                  [
                    'Status',
                    status ? (
                      <StatusBadge
                        key="st"
                        status={status}
                        label={titleCase(status)}
                      />
                    ) : (
                      '—'
                    ),
                  ],
                  [
                    'VPC ID',
                    fw.VpcId ? <Mono key="vpc">{fw.VpcId}</Mono> : '—',
                  ],
                  [
                    'Firewall policy',
                    policyArn ? (
                      <Link
                        key="pol"
                        to={`/network-firewall/policies/${encodeURIComponent(policyArn)}`}
                      >
                        {policyName}
                      </Link>
                    ) : (
                      '—'
                    ),
                  ],
                  ['Delete protection', fw.DeleteProtection ? 'On' : 'Off'],
                  [
                    'Subnet change protection',
                    fw.SubnetChangeProtection ? 'On' : 'Off',
                  ],
                ]}
              />
            </>
          )}
        </div>
      </section>
      {fw ? (
        <section className="aws-card">
          <div className="aws-card-body">
            <h2 className="aws-section-title">Subnet mappings</h2>
            <table
              className="aws-table"
              data-testid="nfw-subnet-mappings-table"
            >
              <thead>
                <tr>
                  <th>Subnet ID</th>
                  <th>IP address type</th>
                </tr>
              </thead>
              <tbody>
                {mappings.length === 0 ? (
                  <EmptyRow
                    colSpan={2}
                    loading={false}
                    loadingText=""
                    title="No subnet mappings"
                  />
                ) : (
                  mappings.map((m) => (
                    <tr key={`${m.SubnetId ?? ''}:${m.IPAddressType ?? ''}`}>
                      <td>
                        <Mono>{m.SubnetId ?? '—'}</Mono>
                      </td>
                      <td>{m.IPAddressType ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  )
}

export function NetworkFirewallFirewallsPage() {
  const { firewallName } = useParams()
  if (firewallName) {
    return <FirewallDetail name={decodeURIComponent(firewallName)} />
  }
  return <FirewallList />
}
