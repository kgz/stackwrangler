import {
  DescribeListenersCommand,
  DescribeLoadBalancerAttributesCommand,
  DescribeLoadBalancersCommand,
  DescribeTagsCommand,
  DescribeTargetGroupAttributesCommand,
  DescribeTargetGroupsCommand,
  DescribeTargetHealthCommand,
  ElasticLoadBalancingV2Client,
  type Listener,
  type LoadBalancer,
  type TargetGroup,
  type TargetHealthDescription,
} from '@aws-sdk/client-elastic-load-balancing-v2'
import { emuCreds } from './emu'

let cached: ElasticLoadBalancingV2Client | undefined
function client() {
  if (!cached) cached = new ElasticLoadBalancingV2Client(emuCreds())
  return cached
}

export async function listLoadBalancers(): Promise<LoadBalancer[]> {
  const out = await client().send(new DescribeLoadBalancersCommand({}))
  return out.LoadBalancers ?? []
}

export async function describeLoadBalancer(
  arn: string,
): Promise<LoadBalancer | null> {
  const out = await client().send(
    new DescribeLoadBalancersCommand({ LoadBalancerArns: [arn] }),
  )
  return out.LoadBalancers?.[0] ?? null
}

export async function listListeners(loadBalancerArn: string): Promise<Listener[]> {
  const out = await client().send(
    new DescribeListenersCommand({ LoadBalancerArn: loadBalancerArn }),
  )
  return out.Listeners ?? []
}

export async function listTargetGroups(
  loadBalancerArn?: string,
): Promise<TargetGroup[]> {
  const out = await client().send(
    new DescribeTargetGroupsCommand(
      loadBalancerArn ? { LoadBalancerArn: loadBalancerArn } : {},
    ),
  )
  return out.TargetGroups ?? []
}

export async function describeTargetHealth(
  targetGroupArn: string,
): Promise<TargetHealthDescription[]> {
  const out = await client().send(
    new DescribeTargetHealthCommand({ TargetGroupArn: targetGroupArn }),
  )
  return out.TargetHealthDescriptions ?? []
}

/**
 * Architecture-map only (#913): LocalEmu DescribeTargetHealth can sit 4–6s even
 * on empty TGs. Cap so server snapshot stays ≤250ms; returns null on abort or
 * error so the caller can surface a map gap instead of silently omitting
 * TG→instance edges. Do not use from Load Balancers UI — that needs the full wait.
 */
const MAP_TG_HEALTH_TIMEOUT_MS = 100

export async function describeTargetHealthForMap(
  targetGroupArn: string,
): Promise<TargetHealthDescription[] | null> {
  try {
    const out = await client().send(
      new DescribeTargetHealthCommand({ TargetGroupArn: targetGroupArn }),
      { abortSignal: AbortSignal.timeout(MAP_TG_HEALTH_TIMEOUT_MS) },
    )
    return out.TargetHealthDescriptions ?? []
  } catch {
    return null
  }
}

export type ElbAttributes = Record<string, string>

function attributesToMap(
  rows: ReadonlyArray<{ Key?: string; Value?: string }> | undefined,
): ElbAttributes {
  const out: ElbAttributes = {}
  for (const row of rows ?? []) {
    if (row.Key !== undefined && row.Value !== undefined) out[row.Key] = row.Value
  }
  return out
}

/** Same latency cap as target health: omit the facts rather than stall the snapshot. */
const MAP_ATTR_TIMEOUT_MS = 400

export async function describeLoadBalancerAttributesForMap(
  loadBalancerArn: string,
): Promise<ElbAttributes | undefined> {
  try {
    const out = await client().send(
      new DescribeLoadBalancerAttributesCommand({
        LoadBalancerArn: loadBalancerArn,
      }),
      { abortSignal: AbortSignal.timeout(MAP_ATTR_TIMEOUT_MS) },
    )
    return attributesToMap(out.Attributes)
  } catch {
    return undefined
  }
}

export async function describeTargetGroupAttributesForMap(
  targetGroupArn: string,
): Promise<ElbAttributes | undefined> {
  try {
    const out = await client().send(
      new DescribeTargetGroupAttributesCommand({
        TargetGroupArn: targetGroupArn,
      }),
      { abortSignal: AbortSignal.timeout(MAP_ATTR_TIMEOUT_MS) },
    )
    return attributesToMap(out.Attributes)
  } catch {
    return undefined
  }
}

/** DescribeTags takes at most 20 ARNs per call. */
export async function describeTagsForMap(
  arns: readonly string[],
): Promise<Record<string, Array<{ Key?: string; Value?: string }>>> {
  const out: Record<string, Array<{ Key?: string; Value?: string }>> = {}
  for (let i = 0; i < arns.length; i += 20) {
    try {
      const res = await client().send(
        new DescribeTagsCommand({ ResourceArns: arns.slice(i, i + 20) }),
        { abortSignal: AbortSignal.timeout(MAP_ATTR_TIMEOUT_MS) },
      )
      for (const row of res.TagDescriptions ?? []) {
        if (row.ResourceArn) out[row.ResourceArn] = row.Tags ?? []
      }
    } catch {
      /* tags optional */
    }
  }
  return out
}

export type HealthByTargetGroup = ReadonlyArray<{
  targetGroupArn: string
  health: TargetHealthDescription[]
}>

export async function describeTargetHealthForGroups(
  groups: TargetGroup[],
): Promise<HealthByTargetGroup> {
  const rows: Array<{
    targetGroupArn: string
    health: TargetHealthDescription[]
  }> = []
  for (const tg of groups) {
    const targetGroupArn = tg.TargetGroupArn ?? ''
    if (!targetGroupArn) continue
    rows.push({
      targetGroupArn,
      health: await describeTargetHealth(targetGroupArn),
    })
  }
  return rows
}

export type {
  Listener,
  LoadBalancer,
  TargetGroup,
  TargetHealthDescription,
}
