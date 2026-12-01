import {
  ACMClient,
  DescribeCertificateCommand,
  ListCertificatesCommand,
  type CertificateDetail,
  type CertificateSummary,
} from '@aws-sdk/client-acm'
import { config } from './config'
import { emuCreds } from './emu'

export type AcmCertificateRow = {
  arn: string
  certificateId: string
  domainName: string
  type: string
  status: string
  inUse: string
  renewalEligibility: string
}

export type AcmCertificateDetail = {
  arn: string
  certificateId: string
  domainName: string
  status: string
  type: string
  inUse: string
  keyAlgorithm: string
  signatureAlgorithm: string
  renewalEligibility: string
  createdAt: Date | undefined
  subjectAlternativeNames: string[]
}

function acmClient(): ACMClient {
  return new ACMClient(emuCreds())
}

export function certificateIdFromArn(arn: string): string {
  const slash = arn.lastIndexOf('/')
  if (slash >= 0 && slash < arn.length - 1) {
    return arn.slice(slash + 1)
  }
  return arn
}

export function certificateArnFromId(certificateId: string): string {
  if (certificateId.startsWith('arn:')) return certificateId
  return `arn:aws:acm:${config.region}:${config.accountId}:certificate/${certificateId}`
}

function typeLabel(type: string | undefined): string {
  if (!type) return '—'
  if (type === 'AMAZON_ISSUED') return 'Amazon issued'
  if (type === 'IMPORTED') return 'Imported'
  if (type === 'PRIVATE') return 'Private'
  return type
}

function statusLabel(status: string | undefined): string {
  if (!status) return '—'
  if (status === 'PENDING_VALIDATION') return 'Pending validation'
  if (status === 'ISSUED') return 'Issued'
  if (status === 'INACTIVE') return 'Inactive'
  if (status === 'EXPIRED') return 'Expired'
  if (status === 'VALIDATION_TIMED_OUT') return 'Validation timed out'
  if (status === 'REVOKED') return 'Revoked'
  if (status === 'FAILED') return 'Failed'
  return status
}

function renewalLabel(value: string | undefined): string {
  if (!value) return '—'
  if (value === 'ELIGIBLE') return 'Eligible'
  if (value === 'INELIGIBLE') return 'Ineligible'
  return value
}

function rowFromSummary(s: CertificateSummary): AcmCertificateRow | null {
  const arn = s.CertificateArn
  if (!arn) return null
  return {
    arn,
    certificateId: certificateIdFromArn(arn),
    domainName: s.DomainName?.trim() ? s.DomainName : '—',
    type: typeLabel(s.Type),
    status: statusLabel(s.Status),
    inUse: s.InUse ? 'Yes' : 'No',
    renewalEligibility: renewalLabel(s.RenewalEligibility),
  }
}

function detailFromCertificate(c: CertificateDetail): AcmCertificateDetail {
  const arn = c.CertificateArn ?? ''
  return {
    arn,
    certificateId: arn ? certificateIdFromArn(arn) : '',
    domainName: c.DomainName?.trim() ? c.DomainName : '—',
    status: statusLabel(c.Status),
    type: typeLabel(c.Type),
    inUse: (c.InUseBy?.length ?? 0) > 0 ? 'Yes' : 'No',
    keyAlgorithm: c.KeyAlgorithm ?? '—',
    signatureAlgorithm: c.SignatureAlgorithm ?? '—',
    renewalEligibility: renewalLabel(c.RenewalEligibility),
    createdAt: c.CreatedAt,
    subjectAlternativeNames: (c.SubjectAlternativeNames ?? []).filter(
      (n): n is string => Boolean(n),
    ),
  }
}

export async function listCertificates(): Promise<AcmCertificateRow[]> {
  const client = acmClient()
  const rows: AcmCertificateRow[] = []
  let nextToken: string | undefined
  do {
    const out = await client.send(
      new ListCertificatesCommand({
        MaxItems: 100,
        NextToken: nextToken,
      }),
    )
    for (const s of out.CertificateSummaryList ?? []) {
      const row = rowFromSummary(s)
      if (row) rows.push(row)
    }
    nextToken = out.NextToken
  } while (nextToken)

  rows.sort((a, b) => a.domainName.localeCompare(b.domainName))
  return rows
}

export async function describeCertificate(
  certificateIdOrArn: string,
): Promise<AcmCertificateDetail> {
  const arn = certificateArnFromId(certificateIdOrArn)
  const out = await acmClient().send(
    new DescribeCertificateCommand({ CertificateArn: arn }),
  )
  if (!out.Certificate) {
    throw new Error(`Certificate not found: ${arn}`)
  }
  return detailFromCertificate(out.Certificate)
}
