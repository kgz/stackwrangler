import type { HistoryEvent } from '@aws-sdk/client-sfn'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { DeadButton, RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  EmptyRow,
  Kv,
  Mono,
  Notices,
  PlainHeader,
  StatusBadge,
} from '../components/ServiceUi'
import { formatServiceDate } from '../lib/format'
import {
  describeExecution,
  executionArnFor,
  getExecutionHistory,
  prettyDefinition,
  type ExecutionDetail,
} from '../lib/sfn'

type DetailTab = 'details' | 'input' | 'output' | 'events'

const TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['details', 'Details'],
  ['input', 'Input'],
  ['output', 'Output'],
  ['events', 'Events'],
]

const STUB_TABS: ReadonlyArray<readonly [string, string]> = [
  ['definition', 'Definition'],
  ['graph', 'Graph'],
]

function executionStatusLabel(status: string | undefined): string {
  if (!status) return '—'
  if (status === 'SUCCEEDED') return 'Succeeded'
  if (status === 'FAILED') return 'Failed'
  if (status === 'RUNNING') return 'Running'
  if (status === 'TIMED_OUT') return 'Timed out'
  if (status === 'ABORTED') return 'Aborted'
  return status
}

function jsonBlock(raw: string, emptyLabel: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return emptyLabel
  return prettyDefinition(trimmed)
}

export function StepFunctionsExecutionDetailPage() {
  const { name: rawSmName, executionName: rawExecName } = useParams()
  const smName = rawSmName ? decodeURIComponent(rawSmName) : ''
  const execName = rawExecName ? decodeURIComponent(rawExecName) : ''
  const [detail, setDetail] = useState<ExecutionDetail | null>(null)
  const [events, setEvents] = useState<HistoryEvent[]>([])
  const [tab, setTab] = useState<DetailTab>('details')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!smName || !execName) return
    setLoading(true)
    setError(null)
    const arn = executionArnFor(smName, execName)
    try {
      const exec = await describeExecution({
        stateMachineName: smName,
        executionName: execName,
      })
      setDetail(exec)
      try {
        setEvents(await getExecutionHistory(exec.executionArn || arn))
      } catch {
        setEvents([])
      }
    } catch (err) {
      setDetail(null)
      setEvents([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [smName, execName])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const title = detail?.name ?? execName
  const backName = detail?.stateMachineName || smName
  const backHref = backName
    ? `/stepfunctions/state-machines/${encodeURIComponent(backName)}`
    : '/stepfunctions'

  const detailRows: Array<[string, ReactNode]> = detail
    ? [
        ['Name', detail.name],
        ['ARN', <Mono key="arn">{detail.executionArn}</Mono>],
        [
          'Status',
          <StatusBadge
            key="status"
            status={detail.status}
            label={executionStatusLabel(detail.status)}
          />,
        ],
        [
          'State machine',
          backName ? (
            <Link key="sm" to={backHref}>
              {backName}
            </Link>
          ) : (
            '—'
          ),
        ],
        ['Started', formatServiceDate(detail.startDate)],
        ['Stopped', formatServiceDate(detail.stopDate)],
      ]
    : []

  if (detail?.error) {
    detailRows.push(['Error', <Mono key="error">{detail.error}</Mono>])
  }
  if (detail?.cause) {
    detailRows.push(['Cause', <Mono key="cause">{detail.cause}</Mono>])
  }

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          <>
            <span>{executionStatusLabel(detail?.status)}</span>
            <span>Started {formatServiceDate(detail?.startDate)}</span>
            <span>Stopped {formatServiceDate(detail?.stopDate)}</span>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <DeadButton>Stop execution</DeadButton>
            <DeadButton>Actions ▾</DeadButton>
          </>
        }
      />
      <p className="aws-desc">
        <Link to={backHref}>← {backName || 'State machines'}</Link>
      </p>
      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`aws-tab${tab === id ? ' active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              data-testid={`sfn-exec-tab-${id}`}
            >
              {label}
            </button>
          ))}
          {STUB_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="aws-tab"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid={`sfn-exec-tab-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="aws-card-body">
          {loading && !detail ? <p className="aws-desc">Loading…</p> : null}

          {tab === 'details' && detail ? (
            <>
              <h2 className="aws-section-title">Execution details</h2>
              <Kv rows={detailRows} />
            </>
          ) : null}

          {tab === 'input' && detail ? (
            <>
              <h2 className="aws-section-title">Input</h2>
              <p className="aws-desc">JSON passed to StartExecution.</p>
              <pre
                className="aws-mono"
                data-testid="sfn-exec-input"
                style={{
                  margin: 0,
                  padding: 12,
                  background: 'var(--aws-surface-2, #f6f5f4)',
                  border: '1px solid var(--aws-border, #d5d0cd)',
                  borderRadius: 4,
                  overflow: 'auto',
                  fontSize: 12,
                  lineHeight: 1.45,
                }}
              >
                {jsonBlock(detail.input, '{}')}
              </pre>
            </>
          ) : null}

          {tab === 'output' && detail ? (
            <>
              <h2 className="aws-section-title">Output</h2>
              <p className="aws-desc">
                JSON result when the execution succeeds.
              </p>
              <pre
                className="aws-mono"
                data-testid="sfn-exec-output"
                style={{
                  margin: 0,
                  padding: 12,
                  background: 'var(--aws-surface-2, #f6f5f4)',
                  border: '1px solid var(--aws-border, #d5d0cd)',
                  borderRadius: 4,
                  overflow: 'auto',
                  fontSize: 12,
                  lineHeight: 1.45,
                }}
              >
                {jsonBlock(
                  detail.output,
                  detail.status === 'SUCCEEDED'
                    ? '(empty)'
                    : 'No output yet',
                )}
              </pre>
            </>
          ) : null}

          {tab === 'events' ? (
            <>
              <h2 className="aws-section-title">Execution event history</h2>
              <p className="aws-desc">
                LocalEmu GetExecutionHistory when available.
              </p>
              <div className="aws-table-wrap">
                <table
                  className="aws-table"
                  data-testid="sfn-exec-events-table"
                >
                  <thead>
                    <tr>
                      <PlainHeader>ID</PlainHeader>
                      <PlainHeader>Type</PlainHeader>
                      <PlainHeader>Timestamp</PlainHeader>
                    </tr>
                  </thead>
                  <tbody>
                    {events.length === 0 ? (
                      <EmptyRow
                        colSpan={3}
                        loading={loading}
                        loadingText="Loading events…"
                        title="No events"
                        text="History is empty or unavailable for this execution."
                      />
                    ) : (
                      events.map((ev) => (
                        <tr
                          key={`${ev.id ?? ''}-${ev.type ?? ''}-${String(ev.timestamp ?? '')}`}
                        >
                          <td>{ev.id ?? '—'}</td>
                          <td>
                            <Mono>{ev.type ?? '—'}</Mono>
                          </td>
                          <td>{formatServiceDate(ev.timestamp)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>
      </section>
    </>
  )
}
