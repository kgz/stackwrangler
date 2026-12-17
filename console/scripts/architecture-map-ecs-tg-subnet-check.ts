/**
 * Pure unit for bin/architecture-map-ecs-tg-subnet-smoke.sh (#914).
 * Hop preference on hand-built edges, then buildNodes / buildEdges + the page's
 * toggle filters on a fixture topology (loaded through Vite SSR — topology.ts
 * pulls AWS SDK clients). No LocalEmu.
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { preferDetailedHops } from '../src/lib/architectureMapLayout.ts'
import type { ArchEdge, ArchNode } from '../src/lib/topology.ts'

const nodesAll: ArchNode[] = [
  { id: 'alb:1', kind: 'alb', layer: 'networking', label: 'alb', meta: [] },
  {
    id: 'tg:1',
    kind: 'target-group',
    layer: 'networking',
    label: 'tg',
    meta: [],
  },
  {
    id: 'ecs-svc:c/s',
    kind: 'ecs-service',
    layer: 'compute',
    label: 'svc',
    meta: [],
  },
  {
    id: 'ecs:c',
    kind: 'ecs-cluster',
    layer: 'compute',
    label: 'cluster',
    meta: [],
  },
  { id: 'ec2:i', kind: 'ec2', layer: 'compute', label: 'i', meta: [] },
]

const edges: ArchEdge[] = [
  { id: 'a-tg', from: 'alb:1', to: 'tg:1', kind: 'traffic', proof: 'listener' },
  {
    id: 'tg-svc',
    from: 'tg:1',
    to: 'ecs-svc:c/s',
    kind: 'traffic',
    proof: 'svc',
  },
  {
    id: 'svc-c',
    from: 'ecs-svc:c/s',
    to: 'ecs:c',
    kind: 'attach',
    proof: 'cluster',
  },
  {
    id: 'a-c',
    from: 'alb:1',
    to: 'ecs:c',
    kind: 'traffic',
    proof: 'short-circuit',
  },
  {
    id: 'tg-i',
    from: 'tg:1',
    to: 'ec2:i',
    kind: 'traffic',
    proof: 'register',
  },
  {
    id: 'a-i',
    from: 'alb:1',
    to: 'ec2:i',
    kind: 'traffic',
    proof: 'short-circuit',
  },
]

function ids(list: ArchEdge[]): string {
  return list
    .map((e) => e.id)
    .sort()
    .join(',')
}

const detailed = preferDetailedHops(edges, nodesAll)
if (ids(detailed) !== 'a-tg,svc-c,tg-i,tg-svc') {
  console.error('toggles-on must drop ALB short-circuits', ids(detailed))
  process.exit(1)
}

const hidden = nodesAll.filter(
  (n) => n.kind !== 'target-group' && n.kind !== 'ecs-service',
)
const scoped = edges.filter(
  (e) =>
    hidden.some((n) => n.id === e.from) && hidden.some((n) => n.id === e.to),
)
const collapsed = preferDetailedHops(scoped, hidden)
if (ids(collapsed) !== 'a-c,a-i') {
  console.error('toggles-off must keep ALB short-circuits', ids(collapsed))
  process.exit(1)
}

const topo = readFileSync('console/src/lib/topology.ts', 'utf8')
for (const need of [
  "| 'ecs-service'",
  "| 'target-group'",
  "| 'subnet'",
  'OPTIONAL_ARCH_KINDS',
  'export function buildNodes',
  'export function buildEdges',
  "kind: 'ecs-service'",
  "kind: 'target-group'",
  "kind: 'subnet'",
]) {
  if (!topo.includes(need)) {
    console.error('topology.ts missing', need)
    process.exit(1)
  }
}

const layout = readFileSync('console/src/lib/architectureMapLayout.ts', 'utf8')
for (const need of [
  "n.kind === 'ecs-service'",
  "n.kind === 'target-group'",
  "n.kind === 'subnet'",
  'export function preferDetailedHops',
  "from './architectureMapAllowEdges.ts'",
]) {
  if (!layout.includes(need)) {
    console.error('architectureMapLayout.ts missing', need)
    process.exit(1)
  }
}
if (/function isAllowEdge\s*\(/.test(layout)) {
  console.error('architectureMapLayout.ts must not reimplement isAllowEdge')
  process.exit(1)
}

const page = readFileSync('console/src/pages/ArchitectureMapPage.tsx', 'utf8')
for (const need of [
  'showEcsServices',
  'showTargetGroups',
  'showSubnets',
  'arch-show-ecs-services',
  'arch-show-target-groups',
  'arch-show-subnets',
  'filterMapNodes',
  'filterMapEdges',
  "case 'ecs-service':",
  "case 'target-group':",
  "case 'subnet':",
]) {
  if (!page.includes(need)) {
    console.error('ArchitectureMapPage.tsx missing', need)
    process.exit(1)
  }
}

const mock = readFileSync(
  'design/stackwrangler-console/screens/architecture-map.html',
  'utf8',
)
for (const need of [
  'data-od-id="toggle-ecs-services"',
  'data-od-id="toggle-target-groups"',
  'data-od-id="toggle-subnets"',
  'ECS services',
  'Target groups',
  'Subnets',
  'data-detail="ecs-services"',
  'data-detail="target-groups"',
  'data-detail="subnets"',
  'data-od-id="node-ecs-svc-web"',
  'data-od-id="node-tg-web"',
  'data-od-id="node-subnet-public"',
  'data-detail-" + detail',
  'body:not([data-detail-ecs-services="on"])',
]) {
  if (!mock.includes(need)) {
    console.error('architecture-map.html mock missing', need)
    process.exit(1)
  }
}
if (
  mock.includes('title="To implement"') &&
  /data-detail-toggle="ecs-services"[^>]*disabled/.test(mock)
) {
  console.error('detail toggles must be wired, not disabled stubs')
  process.exit(1)
}


async function runBehaviouralChecks(): Promise<void> {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const server = await createServer({
    root,
    configFile: `${root}vite.config.ts`,
    logLevel: 'error',
    cacheDir: mkdtempSync(join(tmpdir(), 'arch-map-vite-')),
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true },
    appType: 'custom',
  })
  try {
    const topology = await server.ssrLoadModule('/src/lib/topology.ts')
    const filters = await server.ssrLoadModule(
      '/src/lib/architectureMapFilter.ts',
    )
    const layout = await server.ssrLoadModule(
      '/src/lib/architectureMapLayout.ts',
    )
    if (
      typeof topology.buildNodes !== 'function' ||
      typeof topology.buildEdges !== 'function' ||
      typeof filters.filterMapNodes !== 'function' ||
      typeof filters.filterMapEdges !== 'function' ||
      typeof layout.edgesForMindMap !== 'function'
    ) {
      fail('behavioural: expected buildNodes/buildEdges/filterMap*/edgesForMindMap exports')
    }
    behavioural(
      topology.buildNodes,
      topology.buildEdges,
      topology.isOptionalArchKind,
      filters.filterMapNodes,
      filters.filterMapEdges,
      layout.edgesForMindMap,
    )
  } finally {
    await server.close()
  }
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const ALB_ARN = 'arn:aws:elasticloadbalancing:us-east-1:000000000000:loadbalancer/app/web/1'
const TG_SVC_ARN = 'arn:aws:elasticloadbalancing:us-east-1:000000000000:targetgroup/tg-svc/1'
const TG_EC2_ARN = 'arn:aws:elasticloadbalancing:us-east-1:000000000000:targetgroup/tg-ec2/1'
const CLUSTER_ARN = 'arn:aws:ecs:us-east-1:000000000000:cluster/c1'

const fixture = {
  vpcs: [{ VpcId: 'vpc-1', CidrBlock: '10.0.0.0/16', State: 'available' }],
  subnets: [
    { SubnetId: 'subnet-a', VpcId: 'vpc-1', CidrBlock: '10.0.1.0/24', AvailabilityZone: 'us-east-1a', State: 'available', MapPublicIpOnLaunch: true },
    { SubnetId: 'subnet-b', VpcId: 'vpc-1', CidrBlock: '10.0.2.0/24', AvailabilityZone: 'us-east-1b', State: 'available' },
  ],
  igws: [],
  nats: [{ NatGatewayId: 'nat-1', VpcId: 'vpc-1', SubnetId: 'subnet-a', State: 'available' }],
  routeTables: [],
  loadBalancers: [
    { LoadBalancerArn: ALB_ARN, LoadBalancerName: 'web', Type: 'application', Scheme: 'internal', VpcId: 'vpc-1', State: { Code: 'active' } },
  ],
  targetGroups: [
    { TargetGroupArn: TG_SVC_ARN, TargetGroupName: 'tg-svc', VpcId: 'vpc-1', LoadBalancerArns: [ALB_ARN] },
    { TargetGroupArn: TG_EC2_ARN, TargetGroupName: 'tg-ec2', VpcId: 'vpc-1', LoadBalancerArns: [ALB_ARN] },
  ],
  clusters: [{ clusterName: 'c1', clusterArn: CLUSTER_ARN, status: 'ACTIVE', runningTasksCount: 1 }],
  services: [
    {
      serviceName: 'web',
      serviceArn: `${CLUSTER_ARN.replace(':cluster/', ':service/')}/web`,
      clusterArn: CLUSTER_ARN,
      status: 'ACTIVE',
      networkConfiguration: { awsvpcConfiguration: { subnets: ['subnet-gone', 'subnet-b'] } },
      loadBalancers: [{ targetGroupArn: TG_SVC_ARN }],
    },
  ],
  databases: [],
  queues: [],
  buckets: [],
  roles: [],
  iamUsers: [],
  lambdas: [],
  instances: [
    { InstanceId: 'i-1', SubnetId: 'subnet-a', VpcId: 'vpc-1', State: { Name: 'running' } },
    { InstanceId: 'i-2', SubnetId: 'subnet-b', VpcId: 'vpc-1', State: { Name: 'running' } },
  ],
  hostedZones: [],
  zoneRecords: [],
  autoScalingGroups: [
    {
      AutoScalingGroupName: 'asg-1',
      VPCZoneIdentifier: 'subnet-a, subnet-b',
      Instances: [{ InstanceId: 'i-1', LifecycleState: 'InService' }],
      TargetGroupARNs: [TG_EC2_ARN],
    },
  ],
  tgTargets: { [TG_EC2_ARN]: ['i-1', 'i-2'] },
  tgTargetStates: {},
  securityGroups: [],
  lbTags: {},
  lbAttributes: {},
  tgAttributes: {},
}

const SVC = 'ecs-svc:c1/web'
const TG_SVC = `tg:${TG_SVC_ARN}`
const TG_EC2 = `tg:${TG_EC2_ARN}`
const ALB = `alb:${ALB_ARN}`

function behavioural(
  buildNodes: (topo: typeof fixture) => ArchNode[],
  buildEdges: (
    topo: typeof fixture,
    nodes: ArchNode[],
    roleAllows: never[],
  ) => { edges: ArchEdge[] },
  isOptionalArchKind: (kind: string) => boolean,
  filterMapNodes: (nodes: ArchNode[], opts: FilterOpts) => ArchNode[],
  filterMapEdges: (edges: ArchEdge[], nodes: ArchNode[]) => ArchEdge[],
  edgesForMindMap: (edges: ArchEdge[], nodes: ArchNode[]) => ArchEdge[],
): void {
  const problems: string[] = []
  const expect = (name: string, ok: boolean, detail = ''): void => {
    if (!ok) problems.push(`${name}${detail ? ` — ${detail}` : ''}`)
  }

  const nodes = buildNodes(fixture)
  const { edges } = buildEdges(fixture, nodes, [])
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const hasEdge = (list: ArchEdge[], from: string, to: string): boolean =>
    list.some((e) => e.from === from && e.to === to)

  // buildNodes
  expect('node: tg-svc', byId.get(TG_SVC)?.kind === 'target-group')
  expect('node: tg-ec2', byId.get(TG_EC2)?.kind === 'target-group')
  expect('node: ecs service', byId.get(SVC)?.kind === 'ecs-service')
  expect('node: subnet-a', byId.get('subnet:subnet-a')?.kind === 'subnet')
  expect('node: subnet-b', byId.get('subnet:subnet-b')?.kind === 'subnet')
  expect(
    'service VPC derived from first known awsvpc subnet',
    byId.get(SVC)?.vpcId === 'vpc-1',
    String(byId.get(SVC)?.vpcId),
  )
  expect('tg vpcId carried', byId.get(TG_SVC)?.vpcId === 'vpc-1')
  expect('subnet public band', byId.get('subnet:subnet-a')?.band === 'public')
  expect('subnet app band', byId.get('subnet:subnet-b')?.band === 'app')

  const orphanTopo = {
    ...fixture,
    services: [
      {
        ...fixture.services[0],
        networkConfiguration: { awsvpcConfiguration: { subnets: ['subnet-gone'] } },
      },
    ],
  }
  expect(
    'service VPC undefined when no subnet resolves',
    buildNodes(orphanTopo).find((n) => n.id === SVC)?.vpcId === undefined,
  )
  const noClusterTopo = { ...fixture, clusters: [] }
  expect(
    'service skipped when its cluster node is absent',
    !buildNodes(noClusterTopo).some((n) => n.kind === 'ecs-service'),
  )

  // buildEdges
  expect('edge: LB→TG (service)', hasEdge(edges, ALB, TG_SVC))
  expect('edge: LB→TG (ec2)', hasEdge(edges, ALB, TG_EC2))
  expect('edge: TG→service', hasEdge(edges, TG_SVC, SVC))
  expect('edge: service→cluster', hasEdge(edges, SVC, 'ecs:c1'))
  expect('edge: service→subnet (resolved)', hasEdge(edges, SVC, 'subnet:subnet-b'))
  expect('edge: no service→unknown subnet', !edges.some((e) => e.to === 'subnet:subnet-gone'))
  expect('edge: EC2→subnet', hasEdge(edges, 'ec2:i-1', 'subnet:subnet-a'))
  expect('edge: NAT→subnet', hasEdge(edges, 'nat:nat-1', 'subnet:subnet-a'))
  expect('edge: ASG→subnet a', hasEdge(edges, 'asg:asg-1', 'subnet:subnet-a'))
  expect('edge: ASG→subnet b (trimmed id)', hasEdge(edges, 'asg:asg-1', 'subnet:subnet-b'))
  expect('edge: TG→EC2', hasEdge(edges, TG_EC2, 'ec2:i-1'))
  expect('edge: TG→ASG', hasEdge(edges, TG_EC2, 'asg:asg-1'))
  expect('edge: short-circuit ALB→cluster kept', hasEdge(edges, ALB, 'ecs:c1'))
  expect('edge: short-circuit ALB→EC2 kept', hasEdge(edges, ALB, 'ec2:i-1') && hasEdge(edges, ALB, 'ec2:i-2'))
  expect('edge: TG→standalone EC2', hasEdge(edges, TG_EC2, 'ec2:i-2'))
  expect('edge: short-circuit ALB→ASG kept', hasEdge(edges, ALB, 'asg:asg-1'))

  // Optional kinds
  expect(
    'isOptionalArchKind: optional kinds',
    ['ecs-service', 'target-group', 'subnet'].every((k) => isOptionalArchKind(k)),
  )
  expect(
    'isOptionalArchKind: core kinds not optional',
    ['alb', 'ec2', 'ecs-cluster', 'asg', 'nat'].every((k) => !isOptionalArchKind(k)),
  )

  // Toggle → filter
  const allLayers = {
    edge: true,
    networking: true,
    compute: true,
    data: true,
    messaging: true,
    identity: true,
  }
  const base: FilterOpts = {
    layers: allLayers,
    tenantFilter: 'all',
    showStaff: false,
    findingsOnly: false,
    showEcsServices: false,
    showTargetGroups: false,
    showSubnets: false,
  }
  const mind = edgesForMindMap(edges, nodes)
  const run = (over: Partial<FilterOpts>) => {
    const fn = filterMapNodes(nodes, { ...base, ...over })
    return { nodes: fn, edges: filterMapEdges(mind, fn) }
  }
  const kinds = (list: ArchNode[]): Set<string> => new Set(list.map((n) => n.kind))

  const off = run({})
  expect(
    'toggles off: no optional nodes',
    !['ecs-service', 'target-group', 'subnet'].some((k) => kinds(off.nodes).has(k)),
  )
  expect('toggles off: ALB→cluster', hasEdge(off.edges, ALB, 'ecs:c1'))
  expect('toggles off: ALB→standalone EC2', hasEdge(off.edges, ALB, 'ec2:i-2'))
  expect('toggles off: ALB→ASG→EC2 replaces ALB→member EC2', !hasEdge(off.edges, ALB, 'ec2:i-1') && hasEdge(off.edges, 'asg:asg-1', 'ec2:i-1'))
  expect('toggles off: ALB→ASG', hasEdge(off.edges, ALB, 'asg:asg-1'))
  expect('toggles off: vpc node never drawn', !kinds(off.nodes).has('vpc'))

  const tgOnly = run({ showTargetGroups: true })
  expect('TG only: TG nodes shown', kinds(tgOnly.nodes).has('target-group') && !kinds(tgOnly.nodes).has('ecs-service'))
  expect('TG only: ALB→TG', hasEdge(tgOnly.edges, ALB, TG_SVC) && hasEdge(tgOnly.edges, ALB, TG_EC2))
  expect('TG only: TG→EC2 and TG→ASG', hasEdge(tgOnly.edges, TG_EC2, 'ec2:i-2') && hasEdge(tgOnly.edges, TG_EC2, 'asg:asg-1'))
  expect('TG only: ALB→EC2/ASG short-circuits dropped', !hasEdge(tgOnly.edges, ALB, 'ec2:i-2') && !hasEdge(tgOnly.edges, ALB, 'asg:asg-1'))
  // Documented dead end: the service-backed TG has no outgoing hop while services are hidden;
  // the ALB→cluster short-circuit stays so the LB still reaches the cluster.
  expect('TG only: service-backed TG has no outgoing edge (documented)', !tgOnly.edges.some((e) => e.from === TG_SVC))
  expect('TG only: ALB→cluster short-circuit kept', hasEdge(tgOnly.edges, ALB, 'ecs:c1'))

  const svcOnly = run({ showEcsServices: true })
  expect('services only: service node shown', kinds(svcOnly.nodes).has('ecs-service') && !kinds(svcOnly.nodes).has('target-group'))
  expect('services only: service→cluster', hasEdge(svcOnly.edges, SVC, 'ecs:c1'))
  // Documented dead end: without the TG layer nothing points at the service.
  expect('services only: no inbound edge to service (documented)', !svcOnly.edges.some((e) => e.to === SVC))
  expect('services only: ALB→cluster short-circuit kept', hasEdge(svcOnly.edges, ALB, 'ecs:c1'))
  expect('services only: no service→subnet while subnets hidden', !svcOnly.edges.some((e) => e.from === SVC && e.to.startsWith('subnet:')))

  const both = run({ showEcsServices: true, showTargetGroups: true })
  expect('TG+services: ALB→TG→service→cluster', hasEdge(both.edges, ALB, TG_SVC) && hasEdge(both.edges, TG_SVC, SVC) && hasEdge(both.edges, SVC, 'ecs:c1'))
  expect('TG+services: ALB→cluster short-circuit dropped', !hasEdge(both.edges, ALB, 'ecs:c1'))

  const subOnly = run({ showSubnets: true })
  expect('subnets only: subnet nodes shown', kinds(subOnly.nodes).has('subnet'))
  expect(
    'subnets only: EC2/NAT/ASG→subnet',
    hasEdge(subOnly.edges, 'ec2:i-1', 'subnet:subnet-a') &&
      hasEdge(subOnly.edges, 'nat:nat-1', 'subnet:subnet-a') &&
      hasEdge(subOnly.edges, 'asg:asg-1', 'subnet:subnet-b'),
  )
  expect('subnets only: ALB short-circuits kept', hasEdge(subOnly.edges, ALB, 'ec2:i-2'))

  const all = run({ showEcsServices: true, showTargetGroups: true, showSubnets: true })
  expect('all on: service→subnet', hasEdge(all.edges, SVC, 'subnet:subnet-b'))
  expect('all on: node count', all.nodes.length === off.nodes.length + 5, String(all.nodes.length - off.nodes.length))

  const hiddenLayer = run({
    showEcsServices: true,
    showTargetGroups: true,
    showSubnets: true,
    layers: { ...allLayers, networking: false },
  })
  expect(
    'networking layer off hides TG + subnet even when toggled on',
    !kinds(hiddenLayer.nodes).has('target-group') && !kinds(hiddenLayer.nodes).has('subnet') && kinds(hiddenLayer.nodes).has('ecs-service'),
  )
  expect('findings only hides alert-free optional nodes', run({ findingsOnly: true, showTargetGroups: true }).nodes.length === 0)

  if (problems.length > 0) {
    for (const p of problems) console.error(`FAIL ${p}`)
    fail(`${problems.length} behavioural check(s) failed`)
  }
}

type FilterOpts = {
  layers: Record<string, boolean>
  tenantFilter: string
  showStaff: boolean
  findingsOnly: boolean
  showEcsServices: boolean
  showTargetGroups: boolean
  showSubnets: boolean
}

await runBehaviouralChecks()

console.log('ok architecture-map ecs/tg/subnet optional layers (#914)')
