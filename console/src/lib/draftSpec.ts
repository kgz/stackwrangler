/**
 * Draft intent spec served at GET /api/draft/spec (#932).
 * Types, a validating parser for the draft a canvas pushes, and the pure
 * assembly of baseline + delta + guardrails. No IO, no casts, no HCL.
 * JSON Schema: docs/schemas/architecture-map-draft-spec.schema.json
 */

export const DRAFT_SPEC_SCHEMA_VERSION = 1

export type DraftRelation = 'attach' | 'route' | 'traffic' | 'identity' | 'allow'

const RELATIONS: readonly string[] = [
  'attach',
  'route',
  'traffic',
  'identity',
  'allow',
]

export type DraftBand = 'public' | 'app' | 'data' | 'side'

const BANDS: readonly string[] = ['public', 'app', 'data', 'side']

export type GuardrailSeverity = 'must' | 'should'

const SEVERITIES: readonly string[] = ['must', 'should']

/** A node either already on the map (`baseline`) or added by the draft. */
export type DraftRef = {
  scope: 'baseline' | 'draft'
  id: string
}

export type DraftProperties = Record<string, string | number | boolean>

export type DraftResource = {
  /** Draft-local id; connections and placement point at it. */
  ref: string
  /** Map node kind (`alb`, `ecs-service`, `rds`, …) or any AWS resource slug. */
  kind: string
  name: string
  properties?: DraftProperties
}

export type DraftConnection = {
  id: string
  from: DraftRef
  to: DraftRef
  relation: DraftRelation
  /** IAM / API actions the wiring needs, e.g. `sqs:SendMessage`. */
  suggested_actions: string[]
}

export type DraftPlacement = {
  ref: string
  vpc_id?: string
  subnet_ids?: string[]
  az?: string
  band?: DraftBand
}

export type DraftDelta = {
  added_resources: DraftResource[]
  added_connections: DraftConnection[]
  placement: DraftPlacement[]
}

export type GuardrailRequirement = {
  id: string
  rule: string
  severity: GuardrailSeverity
  /** Resource kinds the rule applies to; empty = every added resource. */
  applies_to: string[]
  description: string
}

/** What a canvas pushes with PUT /api/draft/spec. */
export type DraftIntent = {
  name?: string
  draft_delta: DraftDelta
  guardrail_requirements: GuardrailRequirement[]
}

export type BaselineResource = {
  id: string
  kind: string
  label: string
  arn?: string
  vpc_id?: string
  az?: string
  band?: DraftBand
  subnet_id?: string
}

export type BaselineConnection = {
  from: string
  to: string
  relation: DraftRelation
}

export type BaselineRole = {
  id: string
  name: string
  arn?: string
}

export type BaselineStatus = 'ok' | 'unavailable' | 'not-requested'

export type CurrentBaseline = {
  source: 'topology-snapshot' | 'none'
  status: BaselineStatus
  error?: string
  fetched_at: string | null
  resources: BaselineResource[]
  connections: BaselineConnection[]
  roles: BaselineRole[]
}

export type DraftSpec = {
  schema_version: typeof DRAFT_SPEC_SCHEMA_VERSION
  generated_at: string
  draft: {
    active: boolean
    name: string | null
    updated_at: string | null
  }
  current_baseline: CurrentBaseline
  draft_delta: DraftDelta
  guardrail_requirements: GuardrailRequirement[]
}

/** The slice of the architecture-map IR the baseline is derived from. */
export type TopologyLike = {
  fetchedAt: string
  nodes: Array<{
    id: string
    kind: string
    label: string
    arn?: string
    vpcId?: string
    az?: string
    band?: DraftBand
    meta: Array<{ label: string; value: string }>
  }>
  edges: Array<{ from: string; to: string; kind: string }>
}

export function isTopologyLike(v: unknown): v is TopologyLike {
  return (
    isRecord(v) &&
    typeof v.fetchedAt === 'string' &&
    Array.isArray(v.nodes) &&
    Array.isArray(v.edges)
  )
}

/** Default rules every draft is held to; the canvas may add more. */
export const DEFAULT_GUARDRAILS: readonly GuardrailRequirement[] = [
  {
    id: 'encryption-at-rest',
    rule: 'Storage resources are encrypted at rest',
    severity: 'must',
    applies_to: ['s3', 'rds', 'sqs'],
    description:
      'S3 buckets, RDS instances and SQS queues enable server-side encryption.',
  },
  {
    id: 'no-hairpin',
    rule: 'No target calls its own load balancer',
    severity: 'must',
    applies_to: ['alb', 'target-group', 'ecs-service', 'ec2'],
    description:
      'A target must not reach itself through the NLB/ALB it is registered behind (same-host hairpin / preserve_client_ip self-connection).',
  },
  {
    id: 'least-privilege-actions',
    rule: 'IAM grants only the suggested actions',
    severity: 'must',
    applies_to: ['iam-role', 'lambda', 'ecs-service'],
    description:
      'Grant the actions listed in each connection’s suggested_actions on the specific resource ARN; no Action:* or Resource:*.',
  },
  {
    id: 'subnet-placement',
    rule: 'Placement matches the draft',
    severity: 'should',
    applies_to: [],
    description:
      'Place each resource in the VPC / subnets / AZ named in draft_delta.placement; private tiers have no direct IGW route.',
  },
]

export function emptyBaseline(
  status: BaselineStatus = 'not-requested',
  error?: string,
): CurrentBaseline {
  return {
    source: 'none',
    status,
    ...(error ? { error } : {}),
    fetched_at: null,
    resources: [],
    connections: [],
    roles: [],
  }
}

export function emptyDelta(): DraftDelta {
  return { added_resources: [], added_connections: [], placement: [] }
}

/** Draft Mode off / nothing pushed: the spec carries no baseline or rules. */
export function emptyDraftSpec(now: Date): DraftSpec {
  return {
    schema_version: DRAFT_SPEC_SCHEMA_VERSION,
    generated_at: now.toISOString(),
    draft: { active: false, name: null, updated_at: null },
    current_baseline: emptyBaseline(),
    draft_delta: emptyDelta(),
    guardrail_requirements: [],
  }
}

function isRelation(v: string): v is DraftRelation {
  return RELATIONS.includes(v)
}

function isBand(v: string): v is DraftBand {
  return BANDS.includes(v)
}

function metaValue(
  meta: Array<{ label: string; value: string }>,
  label: string,
): string | undefined {
  const hit = meta.find((m) => m.label === label)
  if (!hit || !hit.value || hit.value === '—') return undefined
  return hit.value
}

export function baselineFromTopology(topo: TopologyLike): CurrentBaseline {
  const resources: BaselineResource[] = []
  const roles: BaselineRole[] = []
  const ids = new Set<string>()
  for (const n of topo.nodes) {
    // Synthetic hubs (IAM Allow fan-out) are map chrome, not resources.
    if (n.kind === 'iam-allows' || n.kind === 'users') continue
    ids.add(n.id)
    const subnetId = metaValue(n.meta, 'Subnet')
    resources.push({
      id: n.id,
      kind: n.kind,
      label: n.label,
      ...(n.arn ? { arn: n.arn } : {}),
      ...(n.vpcId ? { vpc_id: n.vpcId } : {}),
      ...(n.az ? { az: n.az } : {}),
      ...(n.band && isBand(n.band) ? { band: n.band } : {}),
      ...(subnetId ? { subnet_id: subnetId } : {}),
    })
    if (n.kind === 'iam-role') {
      roles.push({
        id: n.id,
        name: n.label,
        ...(n.arn ? { arn: n.arn } : {}),
      })
    }
  }
  const connections: BaselineConnection[] = []
  for (const e of topo.edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || !isRelation(e.kind)) continue
    connections.push({ from: e.from, to: e.to, relation: e.kind })
  }
  return {
    source: 'topology-snapshot',
    status: 'ok',
    fetched_at: topo.fetchedAt,
    resources,
    connections,
    roles,
  }
}

/** Rules the draft pushes plus defaults, de-duplicated by id (draft wins). */
export function mergeGuardrails(
  extra: readonly GuardrailRequirement[],
): GuardrailRequirement[] {
  const byId = new Map<string, GuardrailRequirement>()
  for (const g of DEFAULT_GUARDRAILS) byId.set(g.id, g)
  for (const g of extra) byId.set(g.id, g)
  return [...byId.values()]
}

export type StoredDraft = {
  intent: DraftIntent
  updatedAt: string
}

export function buildDraftSpec(
  stored: StoredDraft | null,
  baseline: CurrentBaseline,
  now: Date,
): DraftSpec {
  if (!stored) return emptyDraftSpec(now)
  return {
    schema_version: DRAFT_SPEC_SCHEMA_VERSION,
    generated_at: now.toISOString(),
    draft: {
      active: true,
      name: stored.intent.name ?? null,
      updated_at: stored.updatedAt,
    },
    current_baseline: baseline,
    draft_delta: stored.intent.draft_delta,
    guardrail_requirements: mergeGuardrails(stored.intent.guardrail_requirements),
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v : undefined
}

function strList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: string[] = []
  for (const item of v) {
    if (typeof item !== 'string' || item.trim() === '') return undefined
    out.push(item)
  }
  return out
}

function parseRef(v: unknown): DraftRef | undefined {
  if (!isRecord(v)) return undefined
  const id = str(v.id)
  if (!id) return undefined
  if (v.scope !== 'baseline' && v.scope !== 'draft') return undefined
  return { scope: v.scope, id }
}

function parseProperties(v: unknown): DraftProperties | undefined {
  if (!isRecord(v)) return undefined
  const out: DraftProperties = {}
  for (const [k, val] of Object.entries(v)) {
    if (
      typeof val !== 'string' &&
      typeof val !== 'number' &&
      typeof val !== 'boolean'
    ) {
      return undefined
    }
    out[k] = val
  }
  return out
}

export type ParseResult =
  | { ok: true; value: DraftIntent }
  | { ok: false; errors: string[] }

/** Validate a pushed draft. Reports every problem, not just the first. */
export function parseDraftIntent(input: unknown): ParseResult {
  const errors: string[] = []
  if (!isRecord(input)) return { ok: false, errors: ['body must be an object'] }
  const deltaIn = input.draft_delta
  if (!isRecord(deltaIn)) {
    return { ok: false, errors: ['draft_delta must be an object'] }
  }

  const resources: DraftResource[] = []
  const refs = new Set<string>()
  const resIn = deltaIn.added_resources ?? []
  if (!Array.isArray(resIn)) errors.push('added_resources must be an array')
  else {
    resIn.forEach((r, i) => {
      const at = `added_resources[${i}]`
      if (!isRecord(r)) return errors.push(`${at} must be an object`)
      const ref = str(r.ref)
      const kind = str(r.kind)
      const name = str(r.name)
      if (!ref) errors.push(`${at}.ref is required`)
      if (!kind) errors.push(`${at}.kind is required`)
      if (!name) errors.push(`${at}.name is required`)
      let properties: DraftProperties | undefined
      if (r.properties !== undefined) {
        properties = parseProperties(r.properties)
        if (!properties) {
          errors.push(`${at}.properties must map to string/number/boolean`)
        }
      }
      if (ref && refs.has(ref)) errors.push(`${at}.ref "${ref}" is duplicated`)
      if (!ref || !kind || !name) return
      refs.add(ref)
      resources.push({ ref, kind, name, ...(properties ? { properties } : {}) })
    })
  }

  const connections: DraftConnection[] = []
  const connIds = new Set<string>()
  const connIn = deltaIn.added_connections ?? []
  if (!Array.isArray(connIn)) errors.push('added_connections must be an array')
  else {
    connIn.forEach((c, i) => {
      const at = `added_connections[${i}]`
      if (!isRecord(c)) return errors.push(`${at} must be an object`)
      const id = str(c.id)
      const from = parseRef(c.from)
      const to = parseRef(c.to)
      const relation = typeof c.relation === 'string' ? c.relation : ''
      const actions = c.suggested_actions === undefined
        ? []
        : strList(c.suggested_actions)
      if (!id) errors.push(`${at}.id is required`)
      if (!from) errors.push(`${at}.from must be {scope, id}`)
      if (!to) errors.push(`${at}.to must be {scope, id}`)
      if (!isRelation(relation)) {
        errors.push(`${at}.relation must be one of ${RELATIONS.join(', ')}`)
      }
      if (!actions) errors.push(`${at}.suggested_actions must be a string array`)
      if (id && connIds.has(id)) errors.push(`${at}.id "${id}" is duplicated`)
      for (const end of [from, to]) {
        if (end?.scope === 'draft' && !refs.has(end.id)) {
          errors.push(`${at} points at unknown draft ref "${end.id}"`)
        }
      }
      if (!id || !from || !to || !isRelation(relation) || !actions) return
      connIds.add(id)
      connections.push({
        id,
        from,
        to,
        relation,
        suggested_actions: actions,
      })
    })
  }

  const placement: DraftPlacement[] = []
  const placeIn = deltaIn.placement ?? []
  if (!Array.isArray(placeIn)) errors.push('placement must be an array')
  else {
    placeIn.forEach((p, i) => {
      const at = `placement[${i}]`
      if (!isRecord(p)) return errors.push(`${at} must be an object`)
      const ref = str(p.ref)
      if (!ref) return errors.push(`${at}.ref is required`)
      if (!refs.has(ref)) errors.push(`${at} points at unknown draft ref "${ref}"`)
      const subnets = p.subnet_ids === undefined ? [] : strList(p.subnet_ids)
      if (!subnets) errors.push(`${at}.subnet_ids must be a string array`)
      const band = typeof p.band === 'string' ? p.band : undefined
      if (p.band !== undefined && (!band || !isBand(band))) {
        errors.push(`${at}.band must be one of ${BANDS.join(', ')}`)
      }
      const vpc = str(p.vpc_id)
      const az = str(p.az)
      if (!subnets) return
      placement.push({
        ref,
        ...(vpc ? { vpc_id: vpc } : {}),
        ...(subnets.length > 0 ? { subnet_ids: subnets } : {}),
        ...(az ? { az } : {}),
        ...(band && isBand(band) ? { band } : {}),
      })
    })
  }

  const guardrails: GuardrailRequirement[] = []
  const guardIn = input.guardrail_requirements ?? []
  if (!Array.isArray(guardIn)) {
    errors.push('guardrail_requirements must be an array')
  } else {
    guardIn.forEach((g, i) => {
      const at = `guardrail_requirements[${i}]`
      if (!isRecord(g)) return errors.push(`${at} must be an object`)
      const id = str(g.id)
      const rule = str(g.rule)
      const description = str(g.description) ?? rule
      const severity = typeof g.severity === 'string' ? g.severity : 'must'
      const appliesTo = g.applies_to === undefined ? [] : strList(g.applies_to)
      if (!id) errors.push(`${at}.id is required`)
      if (!rule) errors.push(`${at}.rule is required`)
      if (!appliesTo) errors.push(`${at}.applies_to must be a string array`)
      if (!SEVERITIES.includes(severity)) {
        errors.push(`${at}.severity must be one of ${SEVERITIES.join(', ')}`)
      }
      if (!id || !rule || !description || !appliesTo) return
      if (severity !== 'must' && severity !== 'should') return
      guardrails.push({
        id,
        rule,
        severity,
        applies_to: appliesTo,
        description,
      })
    })
  }

  const name = input.name === undefined ? undefined : str(input.name)
  if (input.name !== undefined && !name) errors.push('name must be a non-empty string')

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      ...(name ? { name } : {}),
      draft_delta: {
        added_resources: resources,
        added_connections: connections,
        placement,
      },
      guardrail_requirements: guardrails,
    },
  }
}
