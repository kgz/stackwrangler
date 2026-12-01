import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { DeadButton, RefreshButton } from '../components/S3Ui'
import {
  EmptyRow,
  FilterHeader,
  ListCard,
  Notices,
  SelectCell,
  SelectHeader,
  SortHeader,
} from '../components/ServiceUi'
import { listCertificates, type AcmCertificateRow } from '../lib/acm'

export function AcmCertificatesPage() {
  const [certs, setCerts] = useState<AcmCertificateRow[]>([])
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listCertificates()
      setCerts(list)
      setSelected((prev) =>
        prev && list.some((c) => c.arn === prev) ? prev : null,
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
    if (!q) return certs
    return certs.filter(
      (c) =>
        c.domainName.toLowerCase().includes(q) ||
        c.arn.toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q),
    )
  }, [certs, filter])

  function toggle(id: string) {
    setSelected((cur) => (cur === id ? null : id))
  }

  const selectionTitle = selected ? 'To implement' : 'Select a row'

  return (
    <ListCard
      title="Certificates"
      desc="AWS Certificate Manager (ACM) handles the complexity of creating, storing, and renewing public and private SSL/TLS X.509 certificates and keys that protect your AWS websites and applications."
      notices={<Notices error={error} />}
      toolbar={
        <>
          <RefreshButton onClick={() => void refresh()} />
          <button
            type="button"
            className="btn btn-normal"
            disabled
            aria-disabled="true"
            title={selectionTitle}
            data-testid="acm-delete"
          >
            Delete
          </button>
          <div className="spacer" />
          <DeadButton>Import</DeadButton>
          <DeadButton variant="primary">Request</DeadButton>
        </>
      }
      placeholder="Filter certificates by domain name"
      filter={filter}
      onFilter={setFilter}
    >
      <table className="aws-table" data-testid="acm-certificates-table">
        <thead>
          <tr>
            <SelectHeader />
            <SortHeader>Domain name</SortHeader>
            <FilterHeader>Type</FilterHeader>
            <FilterHeader>Status</FilterHeader>
            <FilterHeader>In use?</FilterHeader>
            <FilterHeader>Renewal eligibility</FilterHeader>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <EmptyRow
              colSpan={6}
              loading={loading}
              loadingText="Loading certificates…"
              title="No certificates"
              text="You do not have any certificates in this region."
            />
          ) : (
            filtered.map((c) => {
              const isSelected = selected === c.arn
              return (
                <tr
                  key={c.arn}
                  className={`selectable${isSelected ? ' selected' : ''}`}
                  onClick={() => toggle(c.arn)}
                >
                  <SelectCell
                    name="selected-acm-cert"
                    id={c.arn}
                    selected={isSelected}
                    onToggle={toggle}
                  />
                  <td>
                    <ResourceLabel
                      ids={[c.domainName, c.arn]}
                      detail={isSelected}
                    >
                      <Link
                        to={`/acm/certificates/${encodeURIComponent(c.certificateId)}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {c.domainName}
                      </Link>
                    </ResourceLabel>
                  </td>
                  <td>{c.type}</td>
                  <td>{c.status}</td>
                  <td>{c.inUse}</td>
                  <td>{c.renewalEligibility}</td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </ListCard>
  )
}
