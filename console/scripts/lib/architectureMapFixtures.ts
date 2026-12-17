/**
 * Loads testdata/architecture-map/*.fixture.json into typed topology cases.
 * Shapes are narrowed with guards, never cast.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  ArchEdge,
  ArchEdgeKind,
  ArchLayer,
  ArchNode,
  ArchNodeKind,
  ArchReach,
} from '../../src/lib/topology'

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const NODE_KINDS: readonly string[] = [
  'users', 's3', 'vpc', 'igw', 'nat', 'alb', 'ec2', 'ecs-cluster',
  'ecs-service', 'target-group', 'subnet', 'rds', 'sqs', 'iam-role',
  'iam-user', 'lambda', 'route53', 'asg', 'iam-allows',
]
const LAYERS: readonly string[] = [
  'edge', 'networking', 'compute', 'data', 'messaging', 'identity',
]
const EDGE_KINDS: readonly string[] = [
  'attach', 'route', 'traffic', 'identity', 'allow',
]

function isNodeKind(v: unknown): v is ArchNodeKind {
  return typeof v === 'string' && NODE_KINDS.includes(v)
}
function isLayer(v: unknown): v is ArchLayer {
  return typeof v === 'string' && LAYERS.includes(v)
}
function isEdgeKind(v: unknown): v is ArchEdgeKind {
  return typeof v === 'string' && EDGE_KINDS.includes(v)
}

function isMetaRows(v: unknown): v is Array<{ label: string; value: string }> {
  return (
    Array.isArray(v) &&
    v.every(
      (r) =>
        isRecord(r) &&
        typeof r.label === 'string' &&
        typeof r.value === 'string',
    )
  )
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s) => typeof s === 'string')
}

function isSgRule(v: unknown): boolean {
  return (
    isRecord(v) &&
    typeof v.protocol === 'string' &&
    (v.fromPort === null || typeof v.fromPort === 'number') &&
    (v.toPort === null || typeof v.toPort === 'number') &&
    isStringArray(v.cidrs) &&
    isStringArray(v.groups) &&
    isStringArray(v.prefixLists)
  )
}

function isNaclEntry(v: unknown): boolean {
  return (
    isRecord(v) &&
    typeof v.ruleNumber === 'number' &&
    typeof v.egress === 'boolean' &&
    typeof v.protocol === 'string' &&
    typeof v.allow === 'boolean' &&
    typeof v.cidr === 'string' &&
    (v.fromPort === null || typeof v.fromPort === 'number') &&
    (v.toPort === null || typeof v.toPort === 'number')
  )
}

function isDecision(v: unknown): boolean {
  return (
    isRecord(v) &&
    (v.decision === 'allowed' ||
      v.decision === 'explicitDeny' ||
      v.decision === 'implicitDeny') &&
    isStringArray(v.missing) &&
    isStringArray(v.sids)
  )
}

function isVpcEndpoint(v: unknown): boolean {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    (v.type === 'interface' || v.type === 'gateway') &&
    typeof v.service === 'string' &&
    typeof v.awsService === 'boolean' &&
    (v.privateDns === null || typeof v.privateDns === 'boolean') &&
    isStringArray(v.subnetIds) &&
    isStringArray(v.securityGroupIds) &&
    isStringArray(v.routeTableIds) &&
    (v.sgIngress === undefined ||
      (Array.isArray(v.sgIngress) && v.sgIngress.every(isSgRule))) &&
    (v.policyDocument === undefined || typeof v.policyDocument === 'string')
  )
}

function isPolicyVerdict(v: unknown): boolean {
  return (
    isRecord(v) &&
    typeof v.vpcId === 'string' &&
    (v.via === null || typeof v.via === 'string') &&
    typeof v.action === 'string' &&
    (v.resource === undefined || isDecision(v.resource)) &&
    (v.endpoint === undefined || isDecision(v.endpoint)) &&
    (v.notEvaluated === undefined || typeof v.notEvaluated === 'string')
  )
}

function isReach(v: unknown): v is ArchReach {
  if (!isRecord(v)) return false
  if (v.securityGroupIds !== undefined && !isStringArray(v.securityGroupIds)) {
    return false
  }
  if (
    v.sgIngress !== undefined &&
    !(Array.isArray(v.sgIngress) && v.sgIngress.every(isSgRule))
  ) {
    return false
  }
  if (
    v.naclEntries !== undefined &&
    !(Array.isArray(v.naclEntries) && v.naclEntries.every(isNaclEntry))
  ) {
    return false
  }
  if (v.naclId !== undefined && typeof v.naclId !== 'string') return false
  if (
    v.vpcEndpoints !== undefined &&
    !(Array.isArray(v.vpcEndpoints) && v.vpcEndpoints.every(isVpcEndpoint))
  ) {
    return false
  }
  for (const key of ['dnsSupport', 'dnsHostnames']) {
    if (v[key] !== undefined && typeof v[key] !== 'boolean') return false
  }
  if (
    v.policyVerdicts !== undefined &&
    !(Array.isArray(v.policyVerdicts) && v.policyVerdicts.every(isPolicyVerdict))
  ) {
    return false
  }
  if (v.rtbBySubnet !== undefined && !isRecord(v.rtbBySubnet)) return false
  if (v.lambdaVpc !== undefined) {
    if (
      !isRecord(v.lambdaVpc) ||
      !isStringArray(v.lambdaVpc.subnetIds) ||
      !isStringArray(v.lambdaVpc.securityGroupIds) ||
      (v.lambdaVpc.vpcId !== undefined && typeof v.lambdaVpc.vpcId !== 'string')
    ) {
      return false
    }
  }
  if (v.lbZones !== undefined && !isStringArray(v.lbZones)) return false
  if (v.lbSubnetCidrs !== undefined && !isStringArray(v.lbSubnetCidrs)) {
    return false
  }
  for (const key of ['lbCrossZone', 'preserveClientIp', 'natHasEip']) {
    if (v[key] !== undefined && typeof v[key] !== 'boolean') return false
  }
  for (const key of [
    'privateIp', 'lbType', 'lbScheme', 'targetType', 'tgProtocol', 'healthCheckPort',
    'tgCrossZone', 'natConnectivity',
  ]) {
    if (v[key] !== undefined && typeof v[key] !== 'string') return false
  }
  if (v.trafficPort !== undefined && typeof v.trafficPort !== 'number') {
    return false
  }
  return true
}

export function isArchNode(v: unknown): v is ArchNode {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    isNodeKind(v.kind) &&
    isLayer(v.layer) &&
    typeof v.label === 'string' &&
    isMetaRows(v.meta) &&
    (v.az === undefined || typeof v.az === 'string') &&
    (v.status === undefined || typeof v.status === 'string') &&
    (v.reach === undefined || isReach(v.reach))
  )
}

export function isArchEdge(v: unknown): v is ArchEdge {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.from === 'string' &&
    typeof v.to === 'string' &&
    isEdgeKind(v.kind) &&
    typeof v.proof === 'string'
  )
}

export type FixtureTrace = {
  source: string
  destination: string
  protocol: 'TCP' | 'UDP'
  port: number
  expectReachable: boolean
  expectBlockReason: string | null
}

export type FixtureExpect = {
  alertCount: number | null
  alerts: Array<{ nodeId: string; checkId: string }>
  perNodeCheck: Array<{ nodeId: string; checkId: string; count: number }>
}

export type FixtureCase = {
  id: string
  description: string
  nodes: ArchNode[]
  edges: ArchEdge[]
  traces: FixtureTrace[]
  expect: FixtureExpect
}

function readJson(file: string): unknown {
  const root = process.env.STACKWRANGLER_ROOT || process.cwd()
  return JSON.parse(
    readFileSync(join(root, 'testdata/architecture-map', file), 'utf8'),
  )
}

function parseTrace(v: unknown): FixtureTrace {
  if (
    !isRecord(v) ||
    typeof v.source !== 'string' ||
    typeof v.destination !== 'string' ||
    typeof v.port !== 'number' ||
    typeof v.expectReachable !== 'boolean'
  ) {
    throw new Error('fixture: bad trace row')
  }
  return {
    source: v.source,
    destination: v.destination,
    protocol: v.protocol === 'UDP' ? 'UDP' : 'TCP',
    port: v.port,
    expectReachable: v.expectReachable,
    expectBlockReason:
      typeof v.expectBlockReason === 'string' ? v.expectBlockReason : null,
  }
}

function parseExpect(v: unknown): FixtureExpect {
  if (!isRecord(v)) return { alertCount: null, alerts: [], perNodeCheck: [] }
  const alerts: FixtureExpect['alerts'] = []
  for (const a of Array.isArray(v.alerts) ? v.alerts : []) {
    if (
      isRecord(a) &&
      typeof a.nodeId === 'string' &&
      typeof a.checkId === 'string'
    ) {
      alerts.push({ nodeId: a.nodeId, checkId: a.checkId })
    }
  }
  const perNodeCheck: FixtureExpect['perNodeCheck'] = []
  for (const a of Array.isArray(v.perNodeCheck) ? v.perNodeCheck : []) {
    if (
      isRecord(a) &&
      typeof a.nodeId === 'string' &&
      typeof a.checkId === 'string' &&
      typeof a.count === 'number'
    ) {
      perNodeCheck.push({ nodeId: a.nodeId, checkId: a.checkId, count: a.count })
    }
  }
  return {
    alertCount: typeof v.alertCount === 'number' ? v.alertCount : null,
    alerts,
    perNodeCheck,
  }
}

function parseCase(v: unknown): FixtureCase {
  if (
    !isRecord(v) ||
    typeof v.id !== 'string' ||
    !Array.isArray(v.nodes) ||
    !Array.isArray(v.edges)
  ) {
    throw new Error('fixture: bad case')
  }
  const nodes = v.nodes.filter(isArchNode)
  const edges = v.edges.filter(isArchEdge)
  if (nodes.length !== v.nodes.length) {
    throw new Error(`fixture ${v.id}: invalid node row`)
  }
  if (edges.length !== v.edges.length) {
    throw new Error(`fixture ${v.id}: invalid edge row`)
  }
  return {
    id: v.id,
    description: typeof v.description === 'string' ? v.description : '',
    nodes,
    edges,
    traces: Array.isArray(v.traces) ? v.traces.map(parseTrace) : [],
    expect: parseExpect(v.expect),
  }
}

export function loadCases(file: string): FixtureCase[] {
  const doc = readJson(file)
  if (!isRecord(doc) || !Array.isArray(doc.cases)) {
    throw new Error(`${file}: expected { cases: [] }`)
  }
  return doc.cases.map(parseCase)
}

export function loadCase(file: string, id: string): FixtureCase {
  const hit = loadCases(file).find((c) => c.id === id)
  if (!hit) throw new Error(`${file}: no case ${id}`)
  return hit
}

export type IncludeRef = { file: string; case: string }

function parseIncludes(v: unknown): IncludeRef[] {
  if (!isRecord(v) || !Array.isArray(v.include)) {
    throw new Error('fixture: expected { include: [] }')
  }
  const out: IncludeRef[] = []
  for (const r of v.include) {
    if (isRecord(r) && typeof r.file === 'string' && typeof r.case === 'string') {
      out.push({ file: r.file, case: r.case })
    }
  }
  return out
}

/** Union of the referenced cases; node ids are unique across cases. */
export function mergeCases(refs: readonly IncludeRef[]): {
  nodes: ArchNode[]
  edges: ArchEdge[]
} {
  const nodes = new Map<string, ArchNode>()
  const edges = new Map<string, ArchEdge>()
  for (const ref of refs) {
    const c = loadCase(ref.file, ref.case)
    for (const n of c.nodes) nodes.set(n.id, n)
    for (const e of c.edges) edges.set(e.id, e)
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}

export type AuditPackDoc = {
  requiredBadgeTypes: string[]
  removedStubCheckIds: string[]
  pack: IncludeRef[]
  clean: IncludeRef[]
}

export function loadAuditPack(): AuditPackDoc {
  const doc = readJson('network-audits.fixture.json')
  if (
    !isRecord(doc) ||
    !isStringArray(doc.requiredBadgeTypes) ||
    !isStringArray(doc.removedStubCheckIds)
  ) {
    throw new Error('network-audits.fixture.json: bad shape')
  }
  return {
    requiredBadgeTypes: doc.requiredBadgeTypes,
    removedStubCheckIds: doc.removedStubCheckIds,
    pack: parseIncludes(doc.pack),
    clean: parseIncludes(doc.clean),
  }
}

export function fixtureFileDoc(file: string): Record<string, unknown> {
  const doc = readJson(file)
  if (!isRecord(doc)) throw new Error(`${file}: expected object`)
  return doc
}
