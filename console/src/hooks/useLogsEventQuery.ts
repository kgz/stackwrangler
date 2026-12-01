import { useCallback, useEffect, useRef, useState } from 'react'
import type { FilteredLogEvent } from '@aws-sdk/client-cloudwatch-logs'
import { filterLogEvents } from '../lib/logs'

const TAIL_POLL_MS = 2000
const TAIL_LIMIT = 100
const MAX_EVENTS = 200

export type LogsEventQueryTarget = {
  logGroupName: string
  logStreamNames?: string[]
}

function eventKey(e: FilteredLogEvent, i: number): string {
  return e.eventId ?? `${e.timestamp ?? 0}:${e.message ?? ''}:${i}`
}

function mergeEvents(
  prev: FilteredLogEvent[],
  incoming: FilteredLogEvent[],
): FilteredLogEvent[] {
  const seen = new Set(prev.map((e, i) => eventKey(e, i)))
  const added: FilteredLogEvent[] = []
  for (let i = 0; i < incoming.length; i++) {
    const e = incoming[i]
    const key = eventKey(e, i)
    if (seen.has(key)) continue
    seen.add(key)
    added.push(e)
  }
  if (added.length === 0) return prev
  const merged = [...added, ...prev]
  merged.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
  return merged.slice(0, MAX_EVENTS)
}

function newestTimestamp(events: FilteredLogEvent[]): number | undefined {
  let max = 0
  for (const e of events) {
    if (typeof e.timestamp === 'number' && e.timestamp > max) max = e.timestamp
  }
  return max > 0 ? max : undefined
}

export function useLogsEventQuery(target: LogsEventQueryTarget | null) {
  const [events, setEvents] = useState<FilteredLogEvent[]>([])
  const [pattern, setPattern] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tailing, setTailing] = useState(false)
  const [lastPolledAt, setLastPolledAt] = useState<number | null>(null)
  const eventsRef = useRef(events)
  const patternRef = useRef(pattern)
  const pollInFlight = useRef(false)

  useEffect(() => {
    eventsRef.current = events
  }, [events])

  useEffect(() => {
    patternRef.current = pattern
  }, [pattern])

  const search = useCallback(
    async (filterPattern?: string) => {
      if (!target?.logGroupName) return
      setTailing(false)
      setBusy(true)
      setError(null)
      try {
        const next = await filterLogEvents({
          logGroupName: target.logGroupName,
          logStreamNames: target.logStreamNames,
          filterPattern,
          limit: TAIL_LIMIT,
        })
        setEvents(next)
        setLastPolledAt(Date.now())
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        setEvents([])
      } finally {
        setBusy(false)
      }
    },
    [target],
  )

  const pollOnce = useCallback(async () => {
    if (!target?.logGroupName || pollInFlight.current) return
    pollInFlight.current = true
    try {
      const newest = newestTimestamp(eventsRef.current)
      const startTime = newest !== undefined ? newest + 1 : Date.now() - 60_000
      const incoming = await filterLogEvents({
        logGroupName: target.logGroupName,
        logStreamNames: target.logStreamNames,
        filterPattern: patternRef.current,
        startTime,
        limit: TAIL_LIMIT,
      })
      setEvents((prev) => mergeEvents(prev, incoming))
      setLastPolledAt(Date.now())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      pollInFlight.current = false
    }
  }, [target])

  const startTail = useCallback(async () => {
    if (!target?.logGroupName) return
    setTailing(true)
    setBusy(true)
    setError(null)
    try {
      const next = await filterLogEvents({
        logGroupName: target.logGroupName,
        logStreamNames: target.logStreamNames,
        filterPattern: patternRef.current,
        startTime: Date.now() - 60_000,
        limit: TAIL_LIMIT,
      })
      setEvents(next)
      setLastPolledAt(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setTailing(false)
    } finally {
      setBusy(false)
    }
  }, [target])

  const stopTail = useCallback(() => {
    setTailing(false)
  }, [])

  useEffect(() => {
    if (!tailing) return
    const id = window.setInterval(() => {
      void pollOnce()
    }, TAIL_POLL_MS)
    return () => window.clearInterval(id)
  }, [tailing, pollOnce])

  const streamKey = target?.logStreamNames?.join('\0') ?? ''

  useEffect(() => {
    setTailing(false)
    setEvents([])
    setError(null)
    setLastPolledAt(null)
  }, [target?.logGroupName, streamKey])

  return {
    events,
    pattern,
    setPattern,
    busy,
    error,
    tailing,
    lastPolledAt,
    search,
    startTail,
    stopTail,
  }
}
