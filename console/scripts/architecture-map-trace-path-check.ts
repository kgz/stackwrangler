/**
 * Pure unit for bin/architecture-map-trace-path-smoke.sh — Trace Path hop
 * walk + NLB self-connection (#921 / #922) + SG / cross-zone (#923)
 * + subnet egress / NAT (#924). Topologies come from
 * testdata/architecture-map/*.fixture.json. Bundled with esbuild (no LocalEmu).
 */
import {
  DEST_SG_BLOCK_PREFIX,
  NLB_LOOPBACK_REASON,
  detectHairpinRisks,
  detectLbPathRisks,
  detectSubnetEgressRisks,
  mergeNodeAlerts,
  pickHairpinRisk,
  reachabilityAlerts,
  summarizeRisks,
  traceArchitecturePath,
} from '../src/lib/architectureMapTracePath'
import type { ArchEdge, ArchNode } from '../src/lib/topology'
import {
  fixtureFileDoc,
  loadCases,
  type FixtureCase,
} from './lib/architectureMapFixtures'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

const FIXTURE_FILES = [
  'trace-path-hairpin.fixture.json',
  'trace-path-nlb-loopback.fixture.json',
  'trace-path-sg-crosszone.fixture.json',
  'trace-path-fake-public-nat.fixture.json',
  'trace-path-walk.fixture.json',
  'trace-path-nacl.fixture.json',
]

const CLAIMS_NEVER_EVALUATED = [/SG egress/i, /Route \/ NACL forward/i, /LB listener/i]

function runTraces(file: string, c: FixtureCase) {
  const hairpinRisks = detectHairpinRisks(c.nodes, c.edges)
  for (const t of c.traces) {
    const res = traceArchitecturePath(c.nodes, c.edges, {
      sourceId: t.source,
      destId: t.destination,
      protocol: t.protocol,
      port: t.port,
      hairpin: pickHairpinRisk(hairpinRisks, t.source, t.destination),
    })
    const label = `${file}#${c.id} ${t.source}→${t.destination}`
    if (res.reachable !== t.expectReachable) {
      fail(
        `${label}: reachable=${res.reachable}, expected ${t.expectReachable} (${res.blockedHop?.reason ?? 'no block'})`,
      )
    }
    if (t.expectBlockReason && res.blockedHop?.reason !== t.expectBlockReason) {
      fail(
        `${label}: block reason "${res.blockedHop?.reason}", expected "${t.expectBlockReason}"`,
      )
    }
    for (const hop of res.hops) {
      for (const claim of CLAIMS_NEVER_EVALUATED) {
        if (claim.test(hop.reason)) {
          fail(`${label}: hop claims a check that never ran: "${hop.reason}"`)
        }
      }
      if (hop.status === 'ok' && hop.index > 1) {
        const honest =
          /not evaluated/i.test(hop.reason) ||
          /SG ingress allows/i.test(hop.reason) ||
          /assumed caller/i.test(hop.reason) ||
          /NACL (allows|forward allowed)/i.test(hop.reason)
        if (!honest) fail(`${label}: ok hop is not honest about checks: "${hop.reason}"`)
      }
    }
  }
}

function checkAlerts(file: string, c: FixtureCase) {
  const raw = reachabilityAlerts(c.nodes, c.edges)
  const label = `${file}#${c.id}`
  if (!raw.every((a) => a.source === 'reachability')) {
    fail(`${label}: every alert must be stamped source=reachability`)
  }
  const ids = new Set<string>()
  for (const a of raw) {
    if (ids.has(a.id)) fail(`${label}: duplicate alert id ${a.id}`)
    ids.add(a.id)
  }
  const merged = mergeNodeAlerts(c.nodes, raw)
  const kept = merged.reduce((n, node) => n + (node.alerts?.length ?? 0), 0)
  if (kept !== raw.length) {
    fail(`${label}: mergeNodeAlerts kept ${kept} of ${raw.length} alerts`)
  }
  if (c.expect.alertCount !== null && raw.length !== c.expect.alertCount) {
    fail(
      `${label}: ${raw.length} alerts, expected ${c.expect.alertCount}: ${raw.map((a) => `${a.nodeId}:${a.checkId}`).join(', ')}`,
    )
  }
  for (const want of c.expect.alerts) {
    const node = merged.find((n) => n.id === want.nodeId)
    if (!node?.alerts?.some((a) => a.checkId === want.checkId)) {
      fail(`${label}: missing ${want.checkId} on ${want.nodeId}`)
    }
  }
  for (const want of c.expect.perNodeCheck) {
    const node = merged.find((n) => n.id === want.nodeId)
    const n = node?.alerts?.filter((a) => a.checkId === want.checkId).length ?? 0
    if (n !== want.count) {
      fail(`${label}: ${want.nodeId} has ${n}×${want.checkId}, expected ${want.count}`)
    }
  }
}

let total = 0
for (const file of FIXTURE_FILES) {
  const doc = fixtureFileDoc(file)
  if (typeof doc.issue !== 'number') fail(`${file}: missing issue number`)
  const cases = loadCases(file)
  if (cases.length === 0) fail(`${file}: no cases`)
  for (const c of cases) {
    checkAlerts(file, c)
    runTraces(file, c)
    total += 1
  }
  ok(`${file}: ${cases.length} case(s) — alerts, traces, hop honesty`)
}

// --- Walk shape constraints (inline: tiny graphs, intent is the shape itself) ---
function n(id: string, kind: ArchNode['kind'], layer: ArchNode['layer']): ArchNode {
  return { id, kind, layer, label: id, meta: [] }
}
function e(from: string, to: string, kind: ArchEdge['kind']): ArchEdge {
  return { id: `${kind}:${from}->${to}`, from, to, kind, proof: `${from} ${kind} ${to}` }
}

const split = traceArchitecturePath(
  [n('a', 'ec2', 'compute'), n('b', 'ec2', 'compute'), n('s1', 'subnet', 'networking'), n('s2', 'subnet', 'networking')],
  [e('a', 's1', 'attach'), e('b', 's2', 'attach')],
  { sourceId: 'a', destId: 'b', protocol: 'TCP', port: 80 },
)
if (split.reachable) fail('instances in different subnets with no VPC link must not look reachable')
ok('no shared parent → no route (attach edges are not a free two-way bridge)')

const climbAgain = traceArchitecturePath(
  [n('a', 'ec2', 'compute'), n('b', 'ec2', 'compute'), n('s', 'subnet', 'networking'), n('v', 'vpc', 'networking'), n('igw', 'igw', 'networking')],
  [e('a', 's', 'attach'), e('b', 's', 'attach'), e('s', 'v', 'attach'), e('v', 'igw', 'route')],
  { sourceId: 'a', destId: 'igw', protocol: 'TCP', port: 443 },
)
if (climbAgain.reachable) {
  fail('a VPC-level route summary must not give a subnet an IGW route it lacks')
}
ok('VPC-level route edges are not walked')

const afterDescent = traceArchitecturePath(
  [n('a', 'ec2', 'compute'), n('b', 'ec2', 'compute'), n('s', 'subnet', 'networking'), n('igw', 'igw', 'networking')],
  [e('a', 's', 'attach'), e('b', 's', 'attach'), e('b', 'igw', 'route')],
  { sourceId: 'a', destId: 'igw', protocol: 'TCP', port: 443 },
)
if (afterDescent.reachable) {
  fail('a walk that descends into a sibling instance must not climb out again')
}
ok('descent into a sibling is terminal (no ascend after descend)')

// --- Alert dedupe: many alerts of one checkId on one node all survive ---
const dupNodes: ArchNode[] = [n('x', 'alb', 'networking')]
const merged = mergeNodeAlerts(dupNodes, [
  { id: 'a1', source: 'reachability', severity: 'high', title: 't', detail: 'd', checkId: 'c', nodeId: 'x' },
  { id: 'a2', source: 'reachability', severity: 'high', title: 't', detail: 'd', checkId: 'c', nodeId: 'x' },
  { id: 'a2', source: 'reachability', severity: 'high', title: 't', detail: 'd', checkId: 'c', nodeId: 'x' },
])
if ((merged[0]?.alerts ?? []).length !== 2) {
  fail(`mergeNodeAlerts must dedupe on id only (got ${(merged[0]?.alerts ?? []).length})`)
}
ok('duplicate-alert assertion: dedupe on id, not checkId')

// --- Filtered view (no TG nodes): risks computed from the full graph still block the trace ---
const mismatch = loadCases('trace-path-sg-crosszone.fixture.json').find((c) => c.id === 'sg-mismatch')
if (!mismatch) fail('sg-mismatch fixture missing')
const mismatchTrace = mismatch.traces[0]
if (!mismatchTrace) fail('sg-mismatch fixture has no trace')
const fullLbRisks = detectLbPathRisks(mismatch.nodes, mismatch.edges)
if (fullLbRisks.length === 0) fail('sg-mismatch: full graph must report an LB path risk')
const tgIds = new Set(mismatch.nodes.filter((nd) => nd.kind === 'target-group').map((nd) => nd.id))
const viewNodes = mismatch.nodes.filter((nd) => !tgIds.has(nd.id))
const viewEdges: ArchEdge[] = []
for (const e of mismatch.edges) {
  if (tgIds.has(e.to)) continue
  if (tgIds.has(e.from)) {
    const upstream = mismatch.edges.find((u) => u.to === e.from)
    if (upstream) {
      viewEdges.push({ ...e, id: `view:${upstream.from}->${e.to}`, from: upstream.from })
    }
    continue
  }
  viewEdges.push(e)
}
const viewTrace = traceArchitecturePath(viewNodes, viewEdges, {
  sourceId: mismatchTrace.source,
  destId: mismatchTrace.destination,
  protocol: mismatchTrace.protocol,
  port: mismatchTrace.port,
  lbPathRisks: fullLbRisks,
})
const viewTraceNoRisks = traceArchitecturePath(viewNodes, viewEdges, {
  sourceId: mismatchTrace.source,
  destId: mismatchTrace.destination,
  protocol: mismatchTrace.protocol,
  port: mismatchTrace.port,
})
if (!viewTraceNoRisks.reachable) {
  fail(`premise: blocked by ${viewTraceNoRisks.blockedHop?.reason}`)
}
if (viewTrace.reachable) {
  fail('sg-mismatch through a TG-less view must stay blocked when full-graph risks are passed')
}
ok('TG-less view: trace uses full-graph LB risks')

// --- Banner summary lists every kind with counts ---
const hair = loadCases('trace-path-hairpin.fixture.json').find((c) => c.id === 'nlb-peer-and-self')
const sg = loadCases('trace-path-sg-crosszone.fixture.json').find((c) => c.id === 'cz-two-empty-azs')
const fp = loadCases('trace-path-fake-public-nat.fixture.json').find((c) => c.id === 'fake-public')
if (!hair || !sg || !fp) fail('banner fixtures missing')
const rows = summarizeRisks({
  hairpin: detectHairpinRisks(hair.nodes, hair.edges),
  lbPath: detectLbPathRisks(sg.nodes, sg.edges),
  egress: detectSubnetEgressRisks(fp.nodes, fp.edges),
})
const byKey = new Map(rows.map((r) => [r.key, r.count]))
const expectRows: Array<[string, number]> = [
  ['hairpin-confirmed', 1],
  ['cross-zone-empty-az', 2],
  ['fake-public', 1],
  ['fake-public-no-ip', 1],
]
for (const [key, count] of expectRows) {
  if (byKey.get(key) !== count) {
    fail(`banner row ${key}: ${byKey.get(key)} expected ${count} (${JSON.stringify(rows)})`)
  }
}
ok(`banner summary rows: ${rows.map((r) => `${r.key}×${r.count}`).join(', ')}`)

if (NLB_LOOPBACK_REASON.length === 0 || DEST_SG_BLOCK_PREFIX.length === 0) {
  fail('reason constants must be non-empty')
}
console.log(
  `OK: architecture map Trace Path fixtures (${total} cases) + walk shape + dedupe + banner`,
)
