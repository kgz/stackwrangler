import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { RefreshButton } from '../components/S3Ui'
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
  deleteRepository,
  listRepositories,
  type EcrRepositoryRow,
} from '../lib/ecr'

export function EcrRepositoriesPage() {
  const [repos, setRepos] = useState<EcrRepositoryRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [forceDelete, setForceDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listRepositories()
      setRepos(list)
      setSelected((prev) =>
        prev && list.some((r) => r.name === prev) ? prev : null,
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
    if (!q) return repos
    return repos.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.uri.toLowerCase().includes(q) ||
        r.imageTagMutability.toLowerCase().includes(q) ||
        r.scanOnPush.toLowerCase().includes(q),
    )
  }, [repos, filter])

  const selectedRepo = useMemo(
    () => repos.find((r) => r.name === selected) ?? null,
    [repos, selected],
  )

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  async function onDelete() {
    if (!selectedRepo) return
    setBusy(true)
    setError(null)
    try {
      await deleteRepository(selectedRepo.name, forceDelete)
      setConfirmDelete(false)
      setForceDelete(false)
      setSelected(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmDelete(false)
      setForceDelete(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <ListCard
        title="Private repositories"
        desc="Amazon Elastic Container Registry (ECR) stores, manages, and deploys container images. A repository holds the images for a single application or service."
        notices={<Notices error={error} />}
        toolbar={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled={!selectedRepo || busy}
              title={selectedRepo ? undefined : 'Select a row'}
              onClick={() => {
                setForceDelete(false)
                setConfirmDelete(true)
              }}
              data-testid="ecr-delete"
            >
              Delete
            </button>
            <div className="spacer" />
            <Link
              className="btn btn-primary"
              to="/ecr/create"
              data-testid="ecr-create"
            >
              Create repository
            </Link>
          </>
        }
        placeholder="Filter repositories by name or URI"
        filter={filter}
        onFilter={setFilter}
      >
        <table className="aws-table" data-testid="ecr-repositories-table">
          <thead>
            <tr>
              <SelectHeader />
              <SortHeader>Repository name</SortHeader>
              <SortHeader>URI</SortHeader>
              <FilterHeader>Image tag mutability</FilterHeader>
              <FilterHeader>Scan on push</FilterHeader>
              <SortHeader>Created at</SortHeader>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <EmptyRow
                colSpan={6}
                loading={loading}
                loadingText="Loading repositories…"
                title="No private repositories"
                text="You do not have any private repositories in this region."
              />
            ) : (
              filtered.map((r) => {
                const isSelected = selected === r.name
                return (
                  <tr
                    key={r.name}
                    className={`selectable${isSelected ? ' selected' : ''}`}
                    onClick={() => toggle(r.name)}
                  >
                    <SelectCell
                      name="selected-ecr-repository"
                      id={r.name}
                      selected={isSelected}
                      onToggle={toggle}
                    />
                    <td>
                      <ResourceLabel ids={[r.name, r.uri]} detail={isSelected}>
                        <Link
                          to={`/ecr/repositories/${encodeURIComponent(r.name)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {r.name}
                        </Link>
                      </ResourceLabel>
                    </td>
                    <td>
                      <Mono>{r.uri}</Mono>
                    </td>
                    <td>{r.imageTagMutability}</td>
                    <td>{r.scanOnPush}</td>
                    <td>{formatServiceDate(r.createdAt)}</td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListCard>

      {confirmDelete && selectedRepo ? (
        <div className="modal-backdrop">
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            data-testid="ecr-delete-modal"
          >
            <h3>Delete repository?</h3>
            <p style={{ color: 'var(--awsbox-quiet)', marginTop: 0 }}>
              Permanently delete <strong>{selectedRepo.name}</strong>? This
              action cannot be undone.
            </p>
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
                  Delete the repository and all of its images. Required when
                  the repository still contains images.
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
                disabled={busy}
                onClick={() => void onDelete()}
                data-testid="ecr-confirm-delete"
              >
                {busy ? 'Deleting…' : 'Delete repository'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
