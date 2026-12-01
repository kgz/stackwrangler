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
  listSchedules,
  type SchedulerScheduleRow,
} from '../lib/scheduler'

export function EventBridgeSchedulerSchedulesPage() {
  const [schedules, setSchedules] = useState<SchedulerScheduleRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listSchedules()
      setSchedules(list)
      setSelected((prev) =>
        prev && list.some((s) => (s.arn || `${s.groupName}/${s.name}`) === prev)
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
    if (!q) return schedules
    return schedules.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.arn.toLowerCase().includes(q) ||
        s.groupName.toLowerCase().includes(q) ||
        s.state.toLowerCase().includes(q) ||
        s.targetArn.toLowerCase().includes(q),
    )
  }, [schedules, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  return (
    <ListCard
      title="Schedules"
      desc="Amazon EventBridge Scheduler creates and runs one-time or recurring schedules that invoke AWS service targets."
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <DeadButton title={selected ? undefined : 'Select a row'}>
            Delete
          </DeadButton>
          <div className="spacer" />
          <DeadButton variant="primary">Create schedule</DeadButton>
        </>
      }
      placeholder="Filter schedules by name"
      filter={filter}
      onFilter={setFilter}
    >
      <table
        className="aws-table"
        data-testid="eventbridge-scheduler-schedules-table"
      >
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Name</SortHeader>
            <FilterHeader>Group</FilterHeader>
            <FilterHeader>State</FilterHeader>
            <FilterHeader>Target</FilterHeader>
            <SortHeader>Creation date</SortHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={6}
              loading={loading}
              loadingText="Loading schedules…"
              title="No schedules"
              text="You do not have any schedules in this region."
            />
          ) : (
            filtered.map((s) => {
              const id = s.arn || `${s.groupName}/${s.name}`
              const isSelected = selected === id
              return (
                <tr
                  key={id}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(id)}
                >
                  <SelectCell
                    name="selected-scheduler-schedule"
                    id={id}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel ids={[s.name, s.arn]} detail={isSelected}>
                      {s.name}
                    </ResourceLabel>
                  </td>
                  <td>{s.groupName}</td>
                  <td>{s.state}</td>
                  <td>
                    <Mono>{s.targetArn}</Mono>
                  </td>
                  <td>{formatServiceDate(s.creationDate)}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
