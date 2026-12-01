import {
  GetWebACLCommand,
  ListResourcesForWebACLCommand,
  ListWebACLsCommand,
  WAFV2Client,
  type Rule,
  type Scope,
  type WebACL,
  type WebACLSummary,
} from '@aws-sdk/client-wafv2'
import { emuCreds } from './emu'

export type Wafv2Scope = 'REGIONAL' | 'CLOUDFRONT'

export type WebAclRow = {
  name: string
  id: string
  arn: string
  description: string
  scope: Wafv2Scope
  lockToken: string
}

export type WebAclRuleRow = {
  priority: number
  name: string
  type: string
  action: string
}

export type WebAclDetail = WebAclRow & {
  defaultAction: string
  capacity: string
  metricName: string
  rules: WebAclRuleRow[]
}

function wafClient(): WAFV2Client {
  return new WAFV2Client(emuCreds())
}

function scopeLabel(scope: Wafv2Scope): string {
  return scope === 'CLOUDFRONT' ? 'CloudFront' : 'Regional'
}

function defaultActionLabel(acl: WebACL): string {
  if (acl.DefaultAction?.Allow) return 'Allow'
  if (acl.DefaultAction?.Block) return 'Block'
  return '—'
}

function ruleType(rule: Rule): string {
  const stmt = rule.Statement
  if (!stmt) return '—'
  if (stmt.RateBasedStatement) return 'Rate-based'
  if (stmt.ManagedRuleGroupStatement) return 'Managed rule group'
  if (stmt.RuleGroupReferenceStatement) return 'Rule group'
  if (stmt.ByteMatchStatement) return 'Byte match'
  if (stmt.GeoMatchStatement) return 'Geo match'
  if (stmt.IPSetReferenceStatement) return 'IP set'
  if (stmt.SqliMatchStatement) return 'SQL injection'
  if (stmt.XssMatchStatement) return 'XSS'
  if (stmt.SizeConstraintStatement) return 'Size constraint'
  if (stmt.AndStatement || stmt.OrStatement || stmt.NotStatement) {
    return 'Composite'
  }
  return 'Custom'
}

function ruleAction(rule: Rule): string {
  if (rule.Action?.Allow) return 'Allow'
  if (rule.Action?.Block) return 'Block'
  if (rule.Action?.Count) return 'Count'
  if (rule.Action?.Captcha) return 'CAPTCHA'
  if (rule.Action?.Challenge) return 'Challenge'
  if (rule.OverrideAction?.None) return 'None (override)'
  if (rule.OverrideAction?.Count) return 'Count (override)'
  return '—'
}

function toSummaryRow(
  summary: WebACLSummary,
  scope: Wafv2Scope,
): WebAclRow | null {
  const name = summary.Name
  const id = summary.Id
  const arn = summary.ARN
  if (!name || !id || !arn) return null
  return {
    name,
    id,
    arn,
    description: summary.Description?.trim() ? summary.Description : '—',
    scope,
    lockToken: summary.LockToken ?? '',
  }
}

export function formatWafScope(scope: Wafv2Scope): string {
  return scopeLabel(scope)
}

export async function listWebAcls(scope: Wafv2Scope): Promise<WebAclRow[]> {
  const rows: WebAclRow[] = []
  let nextMarker: string | undefined
  for (;;) {
    const out = await wafClient().send(
      new ListWebACLsCommand({
        Scope: scope as Scope,
        Limit: 100,
        NextMarker: nextMarker,
      }),
    )
    for (const summary of out.WebACLs ?? []) {
      const row = toSummaryRow(summary, scope)
      if (row) rows.push(row)
    }
    nextMarker = out.NextMarker
    if (!nextMarker) break
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

export async function getWebAcl(
  name: string,
  id: string,
  scope: Wafv2Scope,
): Promise<WebAclDetail> {
  const out = await wafClient().send(
    new GetWebACLCommand({
      Name: name,
      Id: id,
      Scope: scope as Scope,
    }),
  )
  const acl = out.WebACL
  if (!acl?.Name || !acl.Id || !acl.ARN) {
    throw new Error(`Web ACL not found: ${name}`)
  }
  const rules: WebAclRuleRow[] = (acl.Rules ?? [])
    .map((rule) => ({
      priority: rule.Priority ?? 0,
      name: rule.Name ?? '—',
      type: ruleType(rule),
      action: ruleAction(rule),
    }))
    .sort((a, b) => a.priority - b.priority)

  return {
    name: acl.Name,
    id: acl.Id,
    arn: acl.ARN,
    description: acl.Description?.trim() ? acl.Description : '—',
    scope,
    lockToken: out.LockToken ?? '',
    defaultAction: defaultActionLabel(acl),
    capacity: acl.Capacity !== undefined ? String(acl.Capacity) : '—',
    metricName: acl.VisibilityConfig?.MetricName ?? '—',
    rules,
  }
}

export async function listAssociatedResources(
  webAclArn: string,
): Promise<string[]> {
  const out = await wafClient().send(
    new ListResourcesForWebACLCommand({
      WebACLArn: webAclArn,
    }),
  )
  return [...(out.ResourceArns ?? [])].sort()
}
