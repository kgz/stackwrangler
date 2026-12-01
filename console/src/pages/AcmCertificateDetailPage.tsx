import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ResourceLabel } from '../components/ResourceLabel'
import { RefreshButton, TO_IMPLEMENT } from '../components/S3Ui'
import {
  DetailHeader,
  Kv,
  Mono,
  Notices,
  StatusBadge,
} from '../components/ServiceUi'
import {
  describeCertificate,
  type AcmCertificateDetail,
} from '../lib/acm'
import { formatServiceDate } from '../lib/format'

export function AcmCertificateDetailPage() {
  const { certificateId: rawId } = useParams()
  const certificateId = rawId ? decodeURIComponent(rawId) : ''
  const [detail, setDetail] = useState<AcmCertificateDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    if (!certificateId) return
    setLoading(true)
    setError(null)
    try {
      const next = await describeCertificate(certificateId)
      setDetail(next)
    } catch (err) {
      setDetail(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [certificateId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  if (!certificateId) {
    return <p className="aws-desc">Missing certificate id.</p>
  }

  const title = detail?.domainName || certificateId

  return (
    <>
      <DetailHeader
        title={
          <ResourceLabel ids={[title, detail?.arn]} detail>
            {title}
          </ResourceLabel>
        }
        subtitle={
          detail ? (
            <>
              <StatusBadge status={detail.status} />
              <span>{detail.type}</span>
              <span>Created {formatServiceDate(detail.createdAt)}</span>
            </>
          ) : undefined
        }
        actions={
          <>
            <RefreshButton onClick={() => void refresh()} />
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid="acm-detail-delete"
            >
              Delete
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
            >
              Actions ▾
            </button>
            <button
              type="button"
              className="btn btn-normal"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid="acm-detail-import"
            >
              Import
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled
              aria-disabled="true"
              title={TO_IMPLEMENT}
              data-testid="acm-detail-request"
            >
              Request a certificate
            </button>
          </>
        }
      />

      <p className="aws-desc">
        <Link to="/acm" data-testid="acm-back-list">
          ← Certificates
        </Link>
      </p>

      <Notices error={error} />

      <section className="aws-card">
        <div className="aws-tabs" role="tablist" data-testid="acm-detail-tabs">
          <button
            type="button"
            className="aws-tab active"
            aria-current="page"
            data-testid="acm-tab-details"
          >
            Certificate details
          </button>
          <button
            type="button"
            className="aws-tab"
            disabled
            aria-disabled="true"
            title={TO_IMPLEMENT}
          >
            Tags
          </button>
        </div>
        <div className="aws-card-body">
          {loading && !detail ? (
            <p className="aws-desc">Loading certificate…</p>
          ) : null}

          {detail ? (
            <>
              <h2 className="aws-section-title">Certificate status</h2>
              <Kv
                rows={[
                  ['Domain name', detail.domainName],
                  ['ARN', <Mono key="arn">{detail.arn}</Mono>],
                  ['Status', detail.status],
                  ['Type', detail.type],
                  ['In use?', detail.inUse],
                  ['Key algorithm', detail.keyAlgorithm],
                  ['Signature algorithm', detail.signatureAlgorithm],
                  ['Renewal eligibility', detail.renewalEligibility],
                  ['Created at', formatServiceDate(detail.createdAt)],
                  [
                    'Subject alternative names',
                    detail.subjectAlternativeNames.length > 0
                      ? detail.subjectAlternativeNames.join(', ')
                      : '—',
                  ],
                ]}
              />
            </>
          ) : null}
        </div>
      </section>
    </>
  )
}
