import {
  DescribeFirewallCommand,
  DescribeFirewallPolicyCommand,
  DescribeRuleGroupCommand,
  ListFirewallPoliciesCommand,
  ListFirewallsCommand,
  ListRuleGroupsCommand,
  NetworkFirewallClient,
  type Firewall,
  type FirewallMetadata,
  type FirewallPolicy,
  type FirewallPolicyMetadata,
  type FirewallPolicyResponse,
  type FirewallStatus,
  type RuleGroup,
  type RuleGroupMetadata,
  type RuleGroupResponse,
  type RuleGroupType,
} from '@aws-sdk/client-network-firewall'
import { emuCreds } from './emu'

function client() {
  return new NetworkFirewallClient(emuCreds())
}

export async function listFirewalls(): Promise<FirewallMetadata[]> {
  const out = await client().send(new ListFirewallsCommand({}))
  return out.Firewalls ?? []
}

export async function describeFirewall(firewallName: string): Promise<{
  firewall: Firewall | undefined
  status: FirewallStatus | undefined
} | null> {
  const out = await client().send(
    new DescribeFirewallCommand({ FirewallName: firewallName }),
  )
  if (!out.Firewall && !out.FirewallStatus) return null
  return {
    firewall: out.Firewall,
    status: out.FirewallStatus,
  }
}

export async function listFirewallPolicies(): Promise<FirewallPolicyMetadata[]> {
  const out = await client().send(new ListFirewallPoliciesCommand({}))
  return out.FirewallPolicies ?? []
}

export async function describeFirewallPolicy(
  firewallPolicyArn: string,
): Promise<{
  response: FirewallPolicyResponse | undefined
  policy: FirewallPolicy | undefined
}> {
  const out = await client().send(
    new DescribeFirewallPolicyCommand({
      FirewallPolicyArn: firewallPolicyArn,
    }),
  )
  return {
    response: out.FirewallPolicyResponse,
    policy: out.FirewallPolicy,
  }
}

export async function listRuleGroups(): Promise<RuleGroupMetadata[]> {
  const out = await client().send(new ListRuleGroupsCommand({}))
  return out.RuleGroups ?? []
}

export async function describeRuleGroup(
  ruleGroupArn: string,
  type?: RuleGroupType,
): Promise<{
  response: RuleGroupResponse | undefined
  ruleGroup: RuleGroup | undefined
}> {
  const out = await client().send(
    new DescribeRuleGroupCommand({
      RuleGroupArn: ruleGroupArn,
      Type: type,
    }),
  )
  return {
    response: out.RuleGroupResponse,
    ruleGroup: out.RuleGroup,
  }
}

export function shortArnName(arn: string | undefined): string {
  if (!arn) return '—'
  const parts = arn.split('/')
  return parts[parts.length - 1] || arn
}

export type {
  Firewall,
  FirewallMetadata,
  FirewallPolicy,
  FirewallPolicyMetadata,
  FirewallPolicyResponse,
  FirewallStatus,
  RuleGroup,
  RuleGroupMetadata,
  RuleGroupResponse,
  RuleGroupType,
}
