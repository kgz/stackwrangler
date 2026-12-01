import { useCallback, useEffect, useMemo, useState } from 'react'
import { ResourceLabel } from '../components/ResourceLabel'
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
import { formatServiceDate } from '../lib/format'
import {
  listScheduleGroups,
  type SchedulerScheduleGroupRow,
} from '../lib/scheduler'

export function EventBridgeSchedulerScheduleGroupsPage() {
  const [groups, setGroups] = useState<SchedulerScheduleGroupRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listScheduleGroups()
      setGroups(list)
      setSelected((prev) =>
        prev && list.some((g) => (g.arn || g.name) === prev) ? prev : null,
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
    if (!q) return groups
    return groups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.arn.toLowerCase().includes(q) ||
        g.state.toLowerCase().includes(q),
    )
  }, [groups, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  return (
    <ListCard
      title="Schedule groups"
      desc="Schedule groups organize related schedules and support tags for environments that share a purpose."
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <DeadButton title={selected ? undefined : 'Select a row'}>
            Delete
          </DeadButton>
          <div className="spacer" />
          <DeadButton variant="primary">Create schedule group</DeadButton>
        </>
      }
      placeholder="Filter schedule groups by name"
      filter={filter}
      onFilter={setFilter}
    >
      <table
        className="aws-table"
        data-testid="eventbridge-scheduler-schedule-groups-table"
      >
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Name</SortHeader>
            <FilterHeader>State</FilterHeader>
            <SortHeader>Arn</SortHeader>
            <SortHeader>Creation date</SortHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={5}
              loading={loading}
              loadingText="Loading schedule groups…"
              title="No schedule groups"
              text="You do not have any custom schedule groups in this region."
            />
          ) : (
            filtered.map((g) => {
              const id = g.arn || g.name
              const isSelected = selected === id
              return (
                <tr
                  key={id}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(id)}
                >
                  <SelectCell
                    name="selected-scheduler-schedule-group"
                    id={id}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[g.name, g.arn]} detail={isSelected}>
                      {g.name}
                    </ResourceLabel>
                  </td>
                  <td>{g.state}</td>
                  <td>
                    <Mono>{g.arn || '—'}</Mono>
                  </td>
                  <td>{formatServiceDate(g.creationDate)}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
