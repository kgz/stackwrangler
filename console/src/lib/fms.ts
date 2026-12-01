import {
  FMSClient,
  GetPolicyCommand,
  ListPoliciesCommand,
  type Policy,
  type PolicySummary,
} from '@aws-sdk/client-fms'
import { emuCreds } from './emu'

export type FmsPolicyRow = {
  policyId: string
  policyName: string
  policyArn: string
  resourceType: string
  securityServiceType: string
  remediationEnabled: boolean
  policyStatus: string
}

export type FmsPolicyDetail = FmsPolicyRow & {
  excludeResourceTags: boolean
  policyUpdateToken: string
  managedServiceData: string
}

function fmsClient(): FMSClient {
  return new FMSClient(emuCreds())
}

function remediationLabel(enabled: boolean | undefined): string {
  return enabled ? 'Enabled' : 'Disabled'
}

function summaryRow(summary: PolicySummary): FmsPolicyRow | null {
  const policyId = summary.PolicyId
  const policyArn = summary.PolicyArn
  const policyName = summary.PolicyName
  if (!policyId || !policyArn || !policyName) return null
  return {
    policyId,
    policyName,
    policyArn,
    resourceType: summary.ResourceType?.trim() ? summary.ResourceType : '—',
    securityServiceType: summary.SecurityServiceType?.trim()
      ? summary.SecurityServiceType
      : '—',
    remediationEnabled: Boolean(summary.RemediationEnabled),
    policyStatus: 'ACTIVE',
  }
}

function detailFromPolicy(
  policy: Policy,
  policyArn: string,
): FmsPolicyDetail | null {
  const policyId = policy.PolicyId
  const policyName = policy.PolicyName
  if (!policyId || !policyName) return null
  const serviceData = policy.SecurityServicePolicyData
  return {
    policyId,
    policyName,
    policyArn,
    resourceType: policy.ResourceType?.trim() ? policy.ResourceType : '—',
    securityServiceType: serviceData?.Type?.trim() ? serviceData.Type : '—',
    remediationEnabled: Boolean(policy.RemediationEnabled),
    policyStatus: policy.PolicyStatus?.trim() ? policy.PolicyStatus : 'ACTIVE',
    excludeResourceTags: Boolean(policy.ExcludeResourceTags),
    policyUpdateToken: policy.PolicyUpdateToken?.trim()
      ? policy.PolicyUpdateToken
      : '—',
    managedServiceData: serviceData?.ManagedServiceData?.trim()
      ? serviceData.ManagedServiceData
      : '—',
  }
}

export function formatRemediation(enabled: boolean): string {
  return remediationLabel(enabled)
}

export async function listPolicies(): Promise<FmsPolicyRow[]> {
  const rows: FmsPolicyRow[] = []
  let nextToken: string | undefined
  for (;;) {
    const out = await fmsClient().send(
      new ListPoliciesCommand({
        MaxResults: 100,
        NextToken: nextToken,
      }),
    )
    for (const summary of out.PolicyList ?? []) {
      const row = summaryRow(summary)
      if (row) rows.push(row)
    }
    nextToken = out.NextToken
    if (!nextToken) break
  }
  rows.sort((a, b) => a.policyName.localeCompare(b.policyName))
  return rows
}

export async function getPolicy(policyId: string): Promise<FmsPolicyDetail> {
  const out = await fmsClient().send(
    new GetPolicyCommand({ PolicyId: policyId }),
  )
  const policy = out.Policy
  const arn = out.PolicyArn
  if (!policy || !arn) {
    throw new Error(`Policy not found: ${policyId}`)
  }
  const detail = detailFromPolicy(policy, arn)
  if (!detail) {
    throw new Error(`Policy not found: ${policyId}`)
  }
  return detail
}
