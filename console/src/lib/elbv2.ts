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
import {
  EMU_SERVER_CONNECT_TIMEOUT_MS,
  emuCreds,
  emuSendOpts,
} from './emu'

let cached: ElasticLoadBalancingV2Client | undefined
function client() {
  if (!cached) cached = new ElasticLoadBalancingV2Client(emuCreds())
  return cached
}

let cachedBg: ElasticLoadBalancingV2Client | undefined
function bgTargetHealthClient() {
  if (!cachedBg) {
    cachedBg = new ElasticLoadBalancingV2Client({
      ...emuCreds(),
      ...(typeof window === 'undefined'
        ? {
            requestHandler: {
              connectionTimeout: EMU_SERVER_CONNECT_TIMEOUT_MS,
              requestTimeout: MAP_TG_HEALTH_CALL_MS,
              throwOnRequestTimeout: true,
            },
          }
        : {}),
    })
  }
  return cachedBg
}

export async function listLoadBalancers(
  signal?: AbortSignal,
): Promise<LoadBalancer[]> {
  const out = await client().send(
    new DescribeLoadBalancersCommand({}),
    emuSendOpts(signal),
  )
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
  signal?: AbortSignal,
): Promise<TargetGroup[]> {
  const out = await client().send(
    new DescribeTargetGroupsCommand(
      loadBalancerArn ? { LoadBalancerArn: loadBalancerArn } : {},
    ),
    emuSendOpts(signal),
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
 * on empty TGs. The snapshot waits at most MAP_TG_HEALTH_WAIT_MS; the real call
 * keeps running in the background and fills a cache, so the next snapshot gets
 * the answer. Returns null only while nothing is cached yet, so the caller can
 * surface a map gap. Do not use from Load Balancers UI — that needs the full wait.
 */
const MAP_TG_HEALTH_WAIT_MS = 100
const MAP_TG_HEALTH_CALL_MS = 30_000
const MAP_TG_HEALTH_FRESH_MS = 30_000

const targetHealthCache = new Map<
  string,
  { at: number; value: TargetHealthDescription[] }
>()
const targetHealthInflight = new Map<
  string,
  Promise<TargetHealthDescription[] | null>
>()

function refreshTargetHealth(
  targetGroupArn: string,
): Promise<TargetHealthDescription[] | null> {
  const running = targetHealthInflight.get(targetGroupArn)
  if (running) return running
  const call = bgTargetHealthClient()
    .send(new DescribeTargetHealthCommand({ TargetGroupArn: targetGroupArn }), {
      abortSignal: AbortSignal.timeout(MAP_TG_HEALTH_CALL_MS),
    })
    .then((out) => {
      const value = out.TargetHealthDescriptions ?? []
      targetHealthCache.set(targetGroupArn, { at: Date.now(), value })
      return value
    })
    .catch(() => null)
    .finally(() => {
      targetHealthInflight.delete(targetGroupArn)
    })
  targetHealthInflight.set(targetGroupArn, call)
  return call
}

export async function describeTargetHealthForMap(
  targetGroupArn: string,
): Promise<TargetHealthDescription[] | null> {
  const hit = targetHealthCache.get(targetGroupArn)
  if (hit && Date.now() - hit.at < MAP_TG_HEALTH_FRESH_MS) return hit.value
  const call = refreshTargetHealth(targetGroupArn)
  if (hit) return hit.value
  return Promise.race([
    call,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), MAP_TG_HEALTH_WAIT_MS),
    ),
  ])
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

function mapAttrSignal(signal?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(MAP_ATTR_TIMEOUT_MS)
  return signal ? AbortSignal.any([timer, signal]) : timer
}

export async function describeLoadBalancerAttributesForMap(
  loadBalancerArn: string,
  signal?: AbortSignal,
): Promise<ElbAttributes | undefined> {
  try {
    const out = await client().send(
      new DescribeLoadBalancerAttributesCommand({
        LoadBalancerArn: loadBalancerArn,
      }),
      { abortSignal: mapAttrSignal(signal) },
    )
    return attributesToMap(out.Attributes)
  } catch {
    return undefined
  }
}

export async function describeTargetGroupAttributesForMap(
  targetGroupArn: string,
  signal?: AbortSignal,
): Promise<ElbAttributes | undefined> {
  try {
    const out = await client().send(
      new DescribeTargetGroupAttributesCommand({
        TargetGroupArn: targetGroupArn,
      }),
      { abortSignal: mapAttrSignal(signal) },
    )
    return attributesToMap(out.Attributes)
  } catch {
    return undefined
  }
}

/** DescribeTags takes at most 20 ARNs per call. */
export async function describeTagsForMap(
  arns: readonly string[],
  signal?: AbortSignal,
): Promise<Record<string, Array<{ Key?: string; Value?: string }>>> {
  const out: Record<string, Array<{ Key?: string; Value?: string }>> = {}
  for (let i = 0; i < arns.length; i += 20) {
    if (signal?.aborted) break
    try {
      const res = await client().send(
        new DescribeTagsCommand({ ResourceArns: arns.slice(i, i + 20) }),
        { abortSignal: mapAttrSignal(signal) },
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
