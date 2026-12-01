import { useCallback, useEffect, useMemo, useState } from 'react'
import { DeadButton, RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  FilterHeader,
  ListCard,
  Mono,
  Notices,
  SelectCell,
  SelectHeader,
  SortHeader,
} from '../components/ServiceUi'
import {
  listHostedZones,
  zoneIdToken,
  zoneTypeLabel,
  type HostedZone,
} from '../lib/route53'

export function Route53HostedZonesPage() {
  const [zones, setZones] = useState<HostedZone[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setZones(await listHostedZones())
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
    if (!q) return zones
    return zones.filter((z) => {
      const id = zoneIdToken(z.Id).toLowerCase()
      const name = (z.Name ?? '').toLowerCase()
      const comment = (z.Config?.Comment ?? '').toLowerCase()
      const type = zoneTypeLabel(z).toLowerCase()
      return (
        id.includes(q) ||
        name.includes(q) ||
        comment.includes(q) ||
        type.includes(q)
      )
    })
  }, [zones, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  return (
    <ListCard
      title="Hosted zones"
      desc="A hosted zone is a container for DNS records that define how traffic is routed for a domain."
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <DeadButton title="Select a row">Actions ▾</DeadButton>
          <div className="spacer" />
          <DeadButton variant="primary">Create hosted zone</DeadButton>
        </>
      }
      placeholder="Search hosted zones"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="route53-hosted-zones-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Hosted zone name</SortHeader>
            <FilterHeader>Type</FilterHeader>
            <SortHeader>Record count</SortHeader>
            <SortHeader>Description</SortHeader>
            <SortHeader>Hosted zone ID</SortHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={6}
              loading={loading}
              loadingText="Loading hosted zones…"
              title="No hosted zones"
            />
          ) : (
            filtered.map((zone) => {
              const id = zoneIdToken(zone.Id)
              const isSelected = selected === id
              return (
                <tr
                  key={id || zone.Name}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(id)}
                >
                  <SelectCell
                    name="selected-hosted-zone"
                    id={id}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>{zone.Name ?? '—'}</td>
                  <td>{zoneTypeLabel(zone)}</td>
                  <td>{zone.ResourceRecordSetCount ?? '—'}</td>
                  <td>{zone.Config?.Comment || '—'}</td>
                  <td>
                    <Mono>{id || '—'}</Mono>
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
