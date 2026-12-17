/**
 * Pure unit for bin/architecture-map-alerts-smoke.sh — exercises
 * attachNodeAlerts / summarizeAlerts against a seed-shaped topology.
 * Bundled with esbuild (no LocalEmu).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  attachNodeAlerts,
  defaultAlertCollectors,
  summarizeAlerts,
} from '../src/lib/nodeAlerts'
import type { AccountTopology, ArchNode } from '../src/lib/topology'
import { isRecord } from './lib/architectureMapFixtures'
import { PROWLER_FINDINGS_FIXTURE } from '../src/lib/prowlerFindingsFixture'

function emptyTopo(nodes: ArchNode[]): AccountTopology {
  return {
    fetchedAt: new Date().toISOString(),
    fetchMs: 0,
    vpcs: [],
    subnets: [],
    igws: [],
    nats: [],
    routeTables: [],
    loadBalancers: [],
    targetGroups: [],
    clusters: [],
    services: [],
    databases: [],
    queues: [],
    buckets: [],
    roles: [],
    iamUsers: [],
    lambdas: [],
    instances: [],
    hostedZones: [],
    zoneRecords: [],
    autoScalingGroups: [],
    tgTargets: {},
    tgTargetStates: {},
    securityGroups: [],
    lbTags: {},
    lbAttributes: {},
    tgAttributes: {},
    nodes,
    edges: [],
    gaps: [],
  }
}

function roleNode(name: string): ArchNode {
  return {
    id: `role:${name}`,
    kind: 'iam-role',
    layer: 'identity',
    label: name,
    band: 'side',
    meta: [{ label: 'Type', value: 'IAM role' }],
  }
}

function allowHub(
  roleName: string,
  opts: { star: boolean; targetCount: number; proof: string },
): ArchNode {
  const roleId = `role:${roleName}`
  const breakdown = Array.from({ length: opts.targetCount }, (_, i) => ({
    targetId: `s3:bucket-${i}`,
    targetLabel: `bucket-${i}`,
    service: 's3',
    proof: opts.proof,
  }))
  return {
    id: `iam-allows:${roleName}`,
    kind: 'iam-allows',
    layer: 'identity',
    label: `IAM Allows (${breakdown.length})`,
    band: 'side',
    roleId,
    allowBreakdown: breakdown,
    meta: [
      { label: 'Type', value: 'IAM Allow hub' },
      { label: 'Role', value: roleName },
      { label: 'Count', value: String(breakdown.length) },
      ...(opts.star
        ? [{ label: 'Wildcard', value: 'Action:* (allow.services has *)' }]
        : []),
      { label: 'Proof', value: opts.proof },
    ],
  }
}

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

// Smoke cds to repo root; bundled outfile lives under /tmp so import.meta.url is useless.
const root = process.env.STACKWRANGLER_ROOT || process.cwd()
const fixturePath = join(
  root,
  'testdata/architecture-map/prowler-findings.fixture.json',
)
const fixtureDoc: unknown = JSON.parse(readFileSync(fixturePath, 'utf8'))
const findings: Array<{ CheckID: string; Status: string; ResourceName: string }> = []
if (isRecord(fixtureDoc) && Array.isArray(fixtureDoc.findings)) {
  for (const f of fixtureDoc.findings) {
    if (
      isRecord(f) &&
      typeof f.CheckID === 'string' &&
      typeof f.Status === 'string' &&
      typeof f.ResourceName === 'string'
    ) {
      findings.push({
        CheckID: f.CheckID,
        Status: f.Status,
        ResourceName: f.ResourceName,
      })
    }
  }
}
if (findings.length < 4) {
  fail('fixture: expected ≥4 findings')
}
const fails = findings.filter((f) => f.Status === 'FAIL')
for (const need of ['arch-map-alb', 'arch-map-task-role', 'arch-map-jobs']) {
  if (!fails.some((f) => f.ResourceName === need)) {
    fail(`fixture missing ResourceName ${need}`)
  }
}
for (const id of fails.map((f) => f.CheckID)) {
  if (!PROWLER_FINDINGS_FIXTURE.some((f) => f.CheckID === id)) {
    fail(`PROWLER_FINDINGS_FIXTURE missing CheckID ${id}`)
  }
}

// Ordinary task role name must NOT trip iam.action_star without a star policy.
const ordinaryName = 'payments-task-role'
const ordinary = emptyTopo([
  roleNode(ordinaryName),
  allowHub(ordinaryName, {
    star: false,
    targetCount: 1,
    proof: 'inline: Allow s3:GetObject on arn:aws:s3:::payments/*',
  }),
  {
    id: 'alb:arch-map-alb',
    kind: 'alb',
    layer: 'networking',
    label: 'arch-map-alb',
    meta: [],
  },
  {
    id: 'sqs:arch-map-jobs',
    kind: 'sqs',
    layer: 'messaging',
    label: 'arch-map-jobs',
    meta: [],
  },
])

const ordinarySummary = summarizeAlerts(ordinary)
const ordinaryAttached = attachNodeAlerts(ordinary)
const ordinaryRole = ordinaryAttached.nodes.find((n) => n.id === `role:${ordinaryName}`)
if (ordinaryRole?.alerts?.some((a) => a.checkId === 'iam.action_star')) {
  fail('iam.action_star must not fire on *-task-role without Action:* policy')
}

// Star policy (topology-parsed Wildcard) must fire — even if the role name is boring.
const starName = 'worker-exec'
const starTopo = emptyTopo([
  roleNode(starName),
  allowHub(starName, {
    star: true,
    targetCount: 4,
    proof: 'inline lab-broad: Allow * on *',
  }),
  {
    id: 'alb:arch-map-alb',
    kind: 'alb',
    layer: 'networking',
    label: 'arch-map-alb',
    meta: [],
  },
  {
    id: 'sqs:arch-map-jobs',
    kind: 'sqs',
    layer: 'messaging',
    label: 'arch-map-jobs',
    meta: [],
  },
  roleNode('arch-map-task-role'),
  allowHub('arch-map-task-role', {
    star: true,
    targetCount: 3,
    proof: 'attached arch-map-broad: Allow * on *',
  }),
])

const sampleCollectors = defaultAlertCollectors({ prowlerSample: true })
const starSummary = summarizeAlerts(starTopo, sampleCollectors)
if ((summarizeAlerts(starTopo).bySource.prowler ?? 0) !== 0) {
  fail('prowler sample findings must be off by default (VITE_ARCH_MAP_PROWLER_SAMPLE)')
}
const sampleAlerts = attachNodeAlerts(starTopo, sampleCollectors).nodes.flatMap(
  (n) => n.alerts ?? [],
)
if (
  !sampleAlerts
    .filter((a) => a.source === 'prowler')
    .every((a) => a.title.startsWith('Sample') && /not a live scan/.test(a.detail))
) {
  fail('prowler fixture alerts must be labelled as sample data')
}
const starAttached = attachNodeAlerts(starTopo)
const starRole = starAttached.nodes.find((n) => n.id === `role:${starName}`)
if (!starRole?.alerts?.some((a) => a.checkId === 'iam.action_star')) {
  fail('iam.action_star missing for role with Wildcard Action:* hub')
}
if ((starSummary.bySource.iam ?? 0) < 1) {
  fail('summarizeAlerts expected iam alerts for star policy topo')
}
if ((starSummary.bySource.prowler ?? 0) < 1) {
  fail(
    `summarizeAlerts expected prowler fixture hits (got ${JSON.stringify(starSummary.bySource)})`,
  )
}
if (starSummary.total < 2) {
  fail(`summarizeAlerts total too low: ${starSummary.total}`)
}
if (ordinarySummary.bySource.iam && ordinarySummary.bySource.iam > 0) {
  // ordinary has only 1 allow target — wide_allow should not fire; action_star already checked
  const iamOnlyStar = ordinaryAttached.nodes
    .flatMap((n) => n.alerts ?? [])
    .filter((a) => a.source === 'iam')
  if (iamOnlyStar.some((a) => a.checkId === 'iam.action_star')) {
    fail('ordinary topo still has action_star')
  }
}

console.log(
  `ok architecture-map alerts (${fails.length} FAIL findings; summarizeAlerts total=${starSummary.total} sources=${JSON.stringify(starSummary.bySource)})`,
)
