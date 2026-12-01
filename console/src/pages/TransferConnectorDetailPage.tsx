import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { RefreshButton } from '../components/S3Ui'
import {
  DetailHeader,
  Kv,
  Mono,
  Notices,
  Section,
  StatusBadge,
  titleCase,
} from '../components/ServiceUi'
import {
  deleteConnector,
  describeConnector,
  testConnection,
  type ConnectorRow,
  type TestConnectionResult,
} from '../lib/transfer-connectors'

export function TransferConnectorDetailPage() {
  const navigate = useNavigate()
  const { connectorId: rawId } = useParams()
  const connectorId = rawId ? decodeURIComponent(rawId) : ''
  const [detail, setDetail] = useState<ConnectorRow | null>(null)
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(
    null,
  )
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!connectorId) return
    setLoading(true)
    setError(null)
    try {
      setDetail(await describeConnector(connectorId))
    } catch (err) {
      setDetail(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [connectorId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function onDelete() {
    if (!connectorId) return
    setBusy(true)
    setError(null)
    try {
      await deleteConnector(connectorId)
      navigate('/transfer/connectors')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function onTest() {
    if (!connectorId) return
    setBusy(true)
    setError(null)
    setToast(null)
    try {
      const result = await testConnection(connectorId)
      setTestResult(result)
      setToast(`Test connection: ${result.status || 'done'}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const title = detail?.connectorId || connectorId || 'Connector'

  return (
    <div data-testid="transfer-connector-detail">
      <DetailHeader
        title={
          <ResourceLabel ids={[title, detail?.arn]} detail>
            {title}
          </ResourceLabel>
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={busy || !detail}
              onClick={() => void onTest()}
              data-testid="transfer-connector-test"
            >
              Test connection
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled={busy || !detail}
              onClick={() => void onDelete()}
              data-testid="transfer-connector-delete"
            >
              Delete
            </button>
          </>
        }
        subtitle={
          detail ? (
            <>
              {detail.status ? (
                <StatusBadge
                  status={detail.status}
                  label={titleCase(detail.status)}
                />
              ) : null}
              <span>
                <Mono>{detail.url || '—'}</Mono>
              </span>
            </>
          ) : null
        }
      />
      <p className="aws-desc">
        <Link to="/transfer/connectors">← Connectors</Link>
      </p>
      <Notices error={error} toast={toast} />
      {loading ? (
        <p className="aws-desc">Loading…</p>
      ) : detail ? (
        <>
          <Section title="Connector details">
            <Kv
              rows={[
                ['Connector ID', <Mono key="id">{detail.connectorId}</Mono>],
                ['URL', <Mono key="url">{detail.url || '—'}</Mono>],
                [
                  'Access role',
                  <Mono key="access">{detail.accessRole || '—'}</Mono>,
                ],
                [
                  'Logging role',
                  <Mono key="logging">{detail.loggingRole || '—'}</Mono>,
                ],
                [
                  'User secret id',
                  <Mono key="secret">{detail.userSecretId || '—'}</Mono>,
                ],
                [
                  'Trusted host keys',
                  detail.trustedHostKeys.length === 0 ? (
                    '—'
                  ) : (
                    <pre
                      key="keys"
                      className="aws-mono"
                      style={{ whiteSpace: 'pre-wrap', margin: 0 }}
                    >
                      {detail.trustedHostKeys.join('\n')}
                    </pre>
                  ),
                ],
                ['ARN', <Mono key="arn">{detail.arn || '—'}</Mono>],
                [
                  'Status',
                  detail.status ? (
                    <StatusBadge
                      key="status"
                      status={detail.status}
                      label={titleCase(detail.status)}
                    />
                  ) : (
                    '—'
                  ),
                ],
              ]}
            />
          </Section>

          <Section title="Test connection result">
            {testResult ? (
              <Kv
                rows={[
                  [
                    'Status',
                    <StatusBadge
                      key="tstatus"
                      status={testResult.status}
                      label={testResult.status || '—'}
                    />,
                  ],
                  ['Status message', testResult.statusMessage || '—'],
                  [
                    'Host key',
                    testResult.hostKey ? (
                      <pre
                        key="host"
                        className="aws-mono"
                        style={{ whiteSpace: 'pre-wrap', margin: 0 }}
                        data-testid="transfer-connector-test-host-key"
                      >
                        {testResult.hostKey}
                      </pre>
                    ) : (
                      '—'
                    ),
                  ],
                ]}
              />
            ) : (
              <p className="aws-desc">
                Run Test connection to verify the SFTP host and secret.
              </p>
            )}
          </Section>
        </>
      ) : null}
    </div>
  )
}
