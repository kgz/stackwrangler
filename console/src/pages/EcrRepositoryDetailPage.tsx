import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  EmptyRow,
  Kv,
  Mono,
  Notices,
  PlainHeader,
} from '../components/ServiceUi'
import { formatServiceDate } from '../lib/format'
import {
  buildPushCommands,
  deleteRepository,
  describeRepository,
  listRepositoryImages,
  type EcrImageRow,
  type EcrRepositoryRow,
} from '../lib/ecr'
import { config } from '../lib/config'

type DetailTab = 'details' | 'images'

type EcrDetail = EcrRepositoryRow & { scanDetail: string }

const LIVE_TABS: ReadonlyArray<readonly [DetailTab, string]> = [
  ['details', 'Details'],
  ['images', 'Images'],
]

const DEAD_TABS: string[] = [
  'Permissions',
  'Lifecycle policy',
  'Scan settings',
]

export function EcrRepositoryDetailPage() {
  const navigate = useNavigate()
  const { name: rawName } = useParams()
  const name = rawName ? decodeURIComponent(rawName) : ''
  const [detail, setDetail] = useState<EcrDetail | null>(null)
  const [images, setImages] = useState<EcrImageRow[]>([])
  const [tab, setTab] = useState<DetailTab>('details')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [forceDelete, setForceDelete] = useState(false)
  const [pushOpen, setPushOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!name) return
    setLoading(true)
    setError(null)
    try {
      const repo = await describeRepository(name)
      setDetail(repo)
      try {
        setImages(await listRepositoryImages(name))
      } catch {
        setImages([])
      }
    } catch (err) {
      setDetail(null)
      setImages([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [name])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const title = detail?.name ?? name
  const hasImages = images.length > 0
  const deleteEnabled = !hasImages || forceDelete

  const pushCommands = useMemo(() => {
    if (!detail) return null
    return buildPushCommands(detail.name, detail.uri)
  }, [detail])

  async function onDelete() {
    if (!detail) return
    if (hasImages && !forceDelete) {
      setError('Select Force delete to delete a repository with images')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await deleteRepository(detail.name, forceDelete || hasImages)
      navigate('/ecr')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmDelete(false)
      setForceDelete(false)
    } finally {
      setBusy(false)
    }
  }

  async function copyCommand(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(id)
      window.setTimeout(() => setCopied(null), 1500)
    } catch {
      setError('Could not copy to clipboard')
    }
  }

  return (
    <>
      <DetailHeader
        title={title}
        subtitle={
          detail ? (
            <>
              <span>Private</span>
              <span>
                <Mono>{detail.uri}</Mono>
              </span>
            </>
          ) : undefined
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={busy || !detail}
              onClick={() => {
                setForceDelete(false)
                setConfirmDelete(true)
              }}
              data-testid="ecr-detail-delete"
            >
              Delete
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled={!detail}
              onClick={() => setPushOpen(true)}
              data-testid="ecr-push-commands"
            >
              View push commands
            </button>
          </>
        }
      />

      <p className="aws-desc">
        <Link to="/ecr" data-testid="ecr-back-list">
          ← Private repositories
        </Link>
      </p>

      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist" data-testid="ecr-detail-tabs">
          {LIVE_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`aws-tab${tab === id ? ' active' : ''}`}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
              data-testid={`ecr-tab-${id}`}
            >
              {label}
            </button>
          ))}
          {DEAD_TABS.map((label) => (
            <button
              key={label}
              type="button"
              className="aws-tab"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="aws-card-body">
          {loading && !detail ? (
            <p className="aws-desc">Loading repository…</p>
          ) : null}

          {tab === 'details' && detail ? (
            <>
              <h2 className="aws-section-title">Repository details</h2>
              <Kv
                rows={[
                  ['Repository name', detail.name],
                  ['Repository URI', <Mono key="uri">{detail.uri}</Mono>],
                  ['Repository ARN', <Mono key="arn">{detail.arn}</Mono>],
                  ['Created at', formatServiceDate(detail.createdAt)],
                  [
                    'Registry ID',
                    <Mono key="reg">{detail.registryId}</Mono>,
                  ],
                  ['Region', config.region],
                  ['Image tag mutability', detail.imageTagMutability],
                  ['Image scanning configuration', detail.scanDetail],
                  ['Encryption type', detail.encryptionType],
                ]}
              />
            </>
          ) : null}

          {tab === 'images' ? (
            <>
              <h2 className="aws-section-title">Images</h2>
              <p className="aws-desc">Image tags pushed to this repository.</p>
              <div className="aws-table-wrap">
                <table className="aws-table" data-testid="ecr-images-table">
                  <thead>
                    <tr>
                      <PlainHeader>Image tag</PlainHeader>
                      <PlainHeader>Image digest</PlainHeader>
                      <PlainHeader>Last pushed</PlainHeader>
                    </tr>
                  </thead>
                  <tbody>
                    {images.length === 0 ? (
                      <EmptyRow
                        colSpan={3}
                        loading={loading}
                        loadingText="Loading images…"
                        title="No images"
                        text="This repository does not have any images."
                      />
                    ) : (
                      images.map((img) => (
                        <tr key={`${img.digest}-${img.tag}`}>
                          <td>
                            <Mono>{img.tag}</Mono>
                          </td>
                          <td>
                            <Mono>{img.digest}</Mono>
                          </td>
                          <td>{formatServiceDate(img.pushedAt)}</td>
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

      {confirmDelete && detail ? (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            data-testid="ecr-delete-modal"
          >
            <h3>Delete repository?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Permanently delete <strong>{detail.name}</strong>? This action
              cannot be undone.
            </p>
            {hasImages ? (
              <p style={{ color: 'var(--awsbox-quiet)' }}>
                This repository contains {images.length} image
                {images.length === 1 ? '' : 's'}. Select Force delete to
                continue.
              </p>
            ) : null}
            <label
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                marginTop: 12,
              }}
            >
              <input
                type="checkbox"
                checked={forceDelete}
                onChange={(e) => setForceDelete(e.target.checked)}
                data-testid="ecr-force-delete"
              />
              <span>
                <strong>Force delete</strong>
                <span
                  style={{
                    display: 'block',
                    color: 'var(--awsbox-quiet)',
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  Delete repository <Mono>{detail.name}</Mono> and all of its
                  images.
                </span>
              </span>
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-normal"
                disabled={busy}
                onClick={() => {
                  setConfirmDelete(false)
                  setForceDelete(false)
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !deleteEnabled}
                title={
                  deleteEnabled
                    ? undefined
                    : 'Select Force delete to delete a repository with images'
                }
                onClick={() => void onDelete()}
                data-testid="ecr-confirm-delete"
              >
                {busy ? 'Deleting…' : 'Delete repository'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pushOpen && detail && pushCommands ? (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            data-testid="ecr-push-modal"
            style={{ width: 'min(780px, 96vw)', maxWidth: '96vw' }}
          >
            <h3>Push commands for {detail.name}</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              <Mono>{detail.uri}</Mono>
            </p>
            <p className="aws-desc">
              Run these commands from the directory that contains your
              Dockerfile. Against LocalEmu, add{' '}
              <code>--endpoint-url</code> / <code>--profile local</code> to the
              login step when needed.
            </p>

            <ol style={{ paddingLeft: 20, marginTop: 16 }}>
              {(
                [
                  ['login', 'Authenticate Docker to the registry', pushCommands.login],
                  ['build', 'Build your Docker image', pushCommands.build],
                  ['tag', 'Tag the image for this repository', pushCommands.tag],
                  ['push', 'Push the image', pushCommands.push],
                ] as const
              ).map(([id, heading, cmd]) => (
                <li key={id} style={{ marginBottom: 14 }}>
                  <strong>{heading}</strong>
                  <div
                    style={{
                      display: 'flex',
                      gap: 8,
                      alignItems: 'flex-start',
                      marginTop: 8,
                    }}
                  >
                    <pre
                      style={{
                        flex: 1,
                        margin: 0,
                        padding: '10px 12px',
                        border: '1px solid var(--awsbox-border)',
                        borderRadius: 8,
                        background: 'var(--awsbox-chrome)',
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12.5,
                      }}
                      data-testid={`ecr-push-cmd-${id}`}
                    >
                      {cmd}
                    </pre>
                    <button
                      type="button"
                      className="btn btn-normal"
                      onClick={() => void copyCommand(id, cmd)}
                      data-testid={`ecr-copy-${id}`}
                    >
                      {copied === id ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </li>
              ))}
            </ol>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPushOpen(false)}
                data-testid="ecr-push-close"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
