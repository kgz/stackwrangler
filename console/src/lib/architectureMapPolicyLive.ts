/**
 * SDK reads for the #929 reachability checks: VPC DNS attributes, endpoints
 * (with endpoint policies), bucket / queue policies, and the LocalEmu IAM
 * evaluator behind `iam:SimulateCustomPolicy`. Every read is non-fatal: a
 * failure becomes a topology gap and the check reports "not evaluated".
 */
import {
  DescribeVpcAttributeCommand,
  DescribeVpcEndpointsCommand,
  EC2Client,
  type Vpc,
  type VpcEndpoint,
} from '@aws-sdk/client-ec2'
import { IAMClient, SimulateCustomPolicyCommand } from '@aws-sdk/client-iam'
import { GetBucketPolicyCommand, S3Client } from '@aws-sdk/client-s3'
import { GetQueueAttributesCommand, SQSClient } from '@aws-sdk/client-sqs'
import {
  type ArchPolicyDecision,
  type Limit,
  type PolicyDecider,
  type PolicyEval,
  type PolicyFacts,
  type VpcDnsFlags,
} from './architectureMapPolicyDeny'
import { config } from './config'
import { emuCreds } from './emu'
import type { TopologyGap } from './topology'

function isPolicyEval(v: unknown): v is PolicyEval {
  return v === 'allowed' || v === 'explicitDeny' || v === 'implicitDeny'
}

/** `iam:SimulateCustomPolicy` → the LocalEmu enforcer evaluator (localemu-patches 20-iam-simulate-policy). */
export function simulateDecider(): PolicyDecider {
  const client = new IAMClient(emuCreds())
  return async (q) => {
    try {
      const out = await client.send(
        new SimulateCustomPolicyCommand({
          PolicyInputList: q.policies,
          ActionNames: [q.action],
          ResourceArns: [q.resourceArn],
          ...(q.resourcePolicy ? { ResourcePolicy: q.resourcePolicy } : {}),
          ContextEntries: Object.entries(q.context).map(([name, value]) => ({
            ContextKeyName: name,
            ContextKeyValues: [value],
            ContextKeyType: 'string',
          })),
        }),
      )
      const r = out.EvaluationResults?.[0]
      if (!r || !isPolicyEval(r.EvalDecision)) return null
      const decision: ArchPolicyDecision = {
        decision: r.EvalDecision,
        missing: [...(r.MissingContextValues ?? [])],
        sids: (r.MatchedStatements ?? [])
          .map((m) => m.SourcePolicyId)
          .filter((id): id is string => Boolean(id)),
      }
      return decision
    } catch {
      return null
    }
  }
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : ''
}

async function vpcDnsFlags(ec2: EC2Client, vpcId: string): Promise<VpcDnsFlags> {
  const [support, hostnames] = await Promise.all([
    ec2
      .send(
        new DescribeVpcAttributeCommand({
          VpcId: vpcId,
          Attribute: 'enableDnsSupport',
        }),
      )
      .then((o) => o.EnableDnsSupport?.Value)
      .catch(() => undefined),
    ec2
      .send(
        new DescribeVpcAttributeCommand({
          VpcId: vpcId,
          Attribute: 'enableDnsHostnames',
        }),
      )
      .then((o) => o.EnableDnsHostnames?.Value)
      .catch(() => undefined),
  ])
  return {
    ...(typeof support === 'boolean' ? { support } : {}),
    ...(typeof hostnames === 'boolean' ? { hostnames } : {}),
  }
}

export type PolicyFactsInput = {
  vpcs: readonly Vpc[]
  buckets: readonly string[]
  queues: ReadonlyArray<{ url: string }>
  limit: Limit
}

export type PolicyFactsRead = {
  facts: PolicyFacts
  gaps: TopologyGap[]
}

/** Read what the policy checks need; unread parts are absent and listed as gaps. */
export async function collectPolicyFacts(
  input: PolicyFactsInput,
): Promise<PolicyFactsRead> {
  const { limit } = input
  const ec2 = new EC2Client(emuCreds())
  const s3 = new S3Client({
    ...emuCreds(),
    endpoint: config.endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const sqs = new SQSClient(emuCreds())

  const vpcIds = input.vpcs
    .map((v) => v.VpcId)
    .filter((id): id is string => Boolean(id))
  const [dnsRows, endpoints, bucketRows, queueRows] = await Promise.all([
    Promise.all(
      vpcIds.map(
        async (id): Promise<[string, VpcDnsFlags]> => [
          id,
          await limit(() => vpcDnsFlags(ec2, id)),
        ],
      ),
    ),
    limit(async (): Promise<VpcEndpoint[] | undefined> => {
      try {
        const out = await ec2.send(new DescribeVpcEndpointsCommand({}))
        return out.VpcEndpoints ?? []
      } catch {
        return undefined
      }
    }),
    Promise.all(
      input.buckets.map(async (name) => {
        const id = `s3:${name}`
        try {
          const out = await limit(() =>
            s3.send(new GetBucketPolicyCommand({ Bucket: name })),
          )
          return { id, doc: out.Policy ?? null, ok: true }
        } catch (err) {
          return errorName(err) === 'NoSuchBucketPolicy'
            ? { id, doc: null, ok: true }
            : { id, doc: null, ok: false }
        }
      }),
    ),
    Promise.all(
      input.queues.map(async (q) => {
        const id = `sqs:${q.url}`
        try {
          const out = await limit(() =>
            sqs.send(
              new GetQueueAttributesCommand({
                QueueUrl: q.url,
                AttributeNames: ['Policy'],
              }),
            ),
          )
          return { id, doc: out.Attributes?.Policy ?? null, ok: true }
        } catch {
          return { id, doc: null, ok: false }
        }
      }),
    ),
  ])

  const vpcDns: Record<string, VpcDnsFlags> = {}
  const dnsMisses: string[] = []
  for (const [id, flags] of dnsRows) {
    vpcDns[id] = flags
    if (flags.support === undefined || flags.hostnames === undefined) {
      dnsMisses.push(id)
    }
  }
  const resourcePolicies: PolicyFacts['resourcePolicies'] = {}
  const policyMisses: string[] = []
  for (const row of [...bucketRows, ...queueRows]) {
    if (row.ok) resourcePolicies[row.id] = row.doc
    else policyMisses.push(row.id)
  }

  const gaps: TopologyGap[] = []
  if (dnsMisses.length > 0) {
    gaps.push({
      id: 'gap-vpc-dns',
      label: `VPC DNS attributes unavailable for ${dnsMisses.length} VPC(s)`,
      detail: `DescribeVpcAttribute failed — DNS-flag badges and the Trace Path resolution check skipped: ${[...dnsMisses].sort().join(', ')}`,
    })
  }
  if (!endpoints) {
    gaps.push({
      id: 'gap-policy-endpoints',
      label: 'VPC endpoints unavailable',
      detail:
        'DescribeVpcEndpoints failed — endpoint policies are not evaluated and Trace Path cannot say which path reaches S3 / SQS',
    })
  }
  if (policyMisses.length > 0) {
    gaps.push({
      id: 'gap-policy-reads',
      label: `Bucket / queue policy unavailable for ${policyMisses.length} resource(s)`,
      detail: `GetBucketPolicy / GetQueueAttributes failed — resource-policy Deny is not evaluated for: ${[...policyMisses].sort().join(', ')}`,
    })
  }
  return {
    facts: {
      vpcDns,
      ...(endpoints ? { endpoints } : {}),
      resourcePolicies,
    },
    gaps,
  }
}

export function policyEvalGap(failures: number): TopologyGap {
  return {
    id: 'gap-policy-eval',
    label: 'Policy evaluator unavailable',
    detail: `iam:SimulateCustomPolicy failed for ${failures} bucket / queue / endpoint policy check(s) — Trace Path reports those policies as not evaluated`,
  }
}
