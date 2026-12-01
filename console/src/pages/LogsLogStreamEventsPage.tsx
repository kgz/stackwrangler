import { useEffect, useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  Mono,
  Notices,
  Section,
  SortHeader,
} from '../components/ServiceUi'
import { useLogsEventQuery } from '../hooks/useLogsEventQuery'

function formatPollTime(ms: number | null): string {
  if (ms === null) return ''
  return new Date(ms).toLocaleTimeString()
}

export function LogsLogStreamEventsPage() {
  const { name: rawName, stream: rawStream } = useParams()
  const name = rawName ? decodeURIComponent(rawName) : ''
  const stream = rawStream ? decodeURIComponent(rawStream) : ''
  const target = useMemo(
    () =>
      name && stream
        ? { logGroupName: name, logStreamNames: [stream] }
        : null,
    [name, stream],
  )
  const {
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
  } = useLogsEventQuery(target)

  useEffect(() => {
    void search()
  }, [search])

  if (!name || !stream) {
    return <p className="aws-desc">Missing log group or stream name.</p>
  }

  const groupHref = `/logs/log-groups/${encodeURIComponent(name)}`

  return (
    <>
      <div className="aws-toolbar">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 className="aws-h1" style={{ margin: 0 }}>
            <Mono>{stream}</Mono>
          </h1>
          <div className="aws-subtitle-row">
            <span>
              Log group: <Mono>{name}</Mono>
            </span>
          </div>
        </div>
        <RefreshButton
          onClick={() => {
            if (tailing) void startTail()
            else void search(pattern)
          }}
        />
      </div>

      <p className="aws-desc">
        <Link to="/logs">Log groups</Link> ›{' '}
        <Link to={groupHref}>
          <Mono>{name}</Mono>
        </Link>{' '}
        › <Mono>{stream}</Mono>
      </p>

      <Notices error={error} />

      <Section title="Log events">
        <p className="aws-desc">
          Search runs a one-shot FilterLogEvents. Tail polls for newer events
          until you Stop.
        </p>
        <div
          className="aws-toolbar"
          style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}
        >
          <label
            className="aws-find"
            style={{ flex: 1, minWidth: 220, maxWidth: 480 }}
          >
            <input
              type="search"
              placeholder="Filter pattern"
              aria-label="Filter pattern"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              data-testid="logs-stream-filter-pattern"
            />
          </label>
          <button
            type="button"
            className="btn btn-normal"
            disabled={busy && !tailing}
            onClick={() => void search(pattern)}
            data-testid="logs-stream-search"
          >
            {busy && !tailing ? 'Loading…' : 'Search'}
          </button>
          <button
            type="button"
            className="btn btn-normal"
            aria-pressed={tailing}
            disabled={busy && !tailing}
            onClick={() => {
              if (tailing) stopTail()
              else void startTail()
            }}
            data-testid="logs-stream-tail"
          >
            {tailing ? 'Stop' : 'Tail'}
          </button>
          {tailing ? (
            <>
              <span className="aws-badge" data-testid="logs-stream-tail-status">
                Tailing…
              </span>
              {lastPolledAt !== null ? (
                <span className="aws-desc" style={{ margin: 0 }}>
                  Last poll {formatPollTime(lastPolledAt)}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="aws-table-wrap" style={{ marginTop: 12 }}>
          <table className="aws-table" data-testid="log-stream-events-table">
            <thead>
              <tr>
                <SortHeader>Timestamp</SortHeader>
                <SortHeader>Message</SortHeader>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <EmptyRow
                  colSpan={2}
                  loading={busy}
                  loadingText="Loading events…"
                  title="No events"
                  text="No events in this stream yet."
                />
              ) : (
                events.map((e, i) => (
                  <tr key={`${e.eventId ?? i}-${e.timestamp ?? i}`}>
                    <td>
                      <Mono>
                        {e.timestamp
                          ? new Date(e.timestamp).toISOString()
                          : '—'}
                      </Mono>
                    </td>
                    <td>
                      <Mono>{e.message ?? ''}</Mono>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <p className="aws-desc" style={{ marginTop: 16 }}>
        <Link to={groupHref}>Back to log group</Link>
      </p>
    </>
  )
}
