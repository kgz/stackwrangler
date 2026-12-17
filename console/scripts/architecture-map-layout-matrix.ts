/**
 * Headless ELK layout matrix for architecture-map seeds (#912).
 * Synthetic graphs (no LocalEmu) shaped like platform / classic / org.
 *
 * Run: ../bin/architecture-map-layout-matrix.sh
 */
import {
  boxesOverlap,
  edgesForMindMap,
  inVpc,
  layoutArchitectureMap,
  preferDetailedHops,
  NODE_H,
  NODE_W,
  type MapLayout,
} from '../src/lib/architectureMapLayout.ts'
import { collapseSiblingStacks } from '../src/lib/architectureMapCollapse.ts'
import type { ArchEdge, ArchLayer, ArchNode, ArchNodeKind } from '../src/lib/topology.ts'

/** Geometric overlap tolerance (px) — boxes may share an edge. */
const OVERLAP_TOL = 1
/** Hull containment slack (px) after ELK padding / pin pass. */
const HULL_TOL = 2

type SeedName = 'platform' | 'classic' | 'org'

type Fixture = {
  name: SeedName
  vpcLabel: string
  nodes: ArchNode[]
  edges: ArchEdge[]
}

function n(
  id: string,
  kind: ArchNodeKind,
  layer: ArchLayer,
  label: string,
  extra: Partial<ArchNode> = {},
): ArchNode {
  return { id, kind, layer, label, meta: [], ...extra }
}

function e(
  id: string,
  from: string,
  to: string,
  kind: ArchEdge['kind'],
  proof: string,
): ArchEdge {
  return { id, from, to, kind, proof }
}

/** Platform seed shape: IGW → ALB → edge EC2 (multi-AZ) → ECS/Lambda → RDS + IAM Allow. */
function platformFixture(): Fixture {
  const vpc = 'vpc-platform'
  const nodes: ArchNode[] = [
    n('users', 'users', 'edge', 'Internet'),
    n('s3:arch-map-static', 's3', 'edge', 'arch-map-static', { tenant: 'platform' }),
    n('s3:arch-map-uploads', 's3', 'edge', 'arch-map-uploads', { tenant: 'platform' }),
    n('igw:igw-platform', 'igw', 'networking', 'arch-map-igw', {
      vpcId: vpc,
      band: 'public',
    }),
    n('alb:arch-map-alb', 'alb', 'networking', 'arch-map-alb', {
      vpcId: vpc,
      band: 'public',
    }),
    n('alb:arch-map-nlb', 'alb', 'networking', 'arch-map-nlb', {
      vpcId: vpc,
      band: 'public',
    }),
    n('tg:arch-map-tg', 'target-group', 'networking', 'arch-map-tg', {
      vpcId: vpc,
      band: 'public',
    }),
    n('tg:arch-map-nlb-tg', 'target-group', 'networking', 'arch-map-nlb-tg', {
      vpcId: vpc,
      band: 'public',
    }),
    n('subnet:public-a', 'subnet', 'networking', 'arch-map-public-a', {
      vpcId: vpc,
      az: 'us-east-1a',
      band: 'public',
    }),
    n('subnet:app-a', 'subnet', 'networking', 'arch-map-app-a', {
      vpcId: vpc,
      az: 'us-east-1a',
      band: 'app',
    }),
    n('ec2:edge-a', 'ec2', 'compute', 'arch-map-edge-a', {
      vpcId: vpc,
      az: 'us-east-1a',
      band: 'public',
    }),
    n('ec2:edge-b', 'ec2', 'compute', 'arch-map-edge-b', {
      vpcId: vpc,
      az: 'us-east-1b',
      band: 'public',
    }),
    n('ec2:edge-c', 'ec2', 'compute', 'arch-map-edge-c', {
      vpcId: vpc,
      az: 'us-east-1c',
      band: 'public',
    }),
    n('ecs:api', 'ecs-cluster', 'compute', 'arch-map-ecs-api', { vpcId: vpc }),
    n('ecs:worker', 'ecs-cluster', 'compute', 'arch-map-ecs-worker', { vpcId: vpc }),
    n('ecs:jobs', 'ecs-cluster', 'compute', 'arch-map-ecs-jobs', { vpcId: vpc }),
    n('ecs-svc:api/web', 'ecs-service', 'compute', 'arch-map-svc', { vpcId: vpc }),
    n('lambda:webhook', 'lambda', 'compute', 'arch-map-webhook', { vpcId: vpc }),
    n('lambda:glue', 'lambda', 'compute', 'arch-map-glue', { vpcId: vpc }),
    n('rds:app', 'rds', 'data', 'arch-map-app-db', { vpcId: vpc, az: 'us-east-1a' }),
    n('rds:analytics', 'rds', 'data', 'arch-map-analytics-db', {
      vpcId: vpc,
      az: 'us-east-1b',
    }),
    n('rds:shared', 'rds', 'data', 'arch-map-shared-db', { vpcId: vpc, az: 'us-east-1c' }),
    n('sqs:jobs', 'sqs', 'messaging', 'arch-map-jobs', { tenant: 'platform' }),
    n('sqs:dlq', 'sqs', 'messaging', 'arch-map-dlq', { tenant: 'platform' }),
    n('role:task', 'iam-role', 'identity', 'arch-map-task-role'),
  ]
  const edges: ArchEdge[] = [
    e('t1', 'users', 'alb:arch-map-alb', 'traffic', 'internet-facing ALB'),
    e('t2', 'users', 'alb:arch-map-nlb', 'traffic', 'internet-facing NLB'),
    e('a1', 'igw:igw-platform', 'alb:arch-map-alb', 'attach', 'IGW attachment'),
    e('tg1', 'alb:arch-map-alb', 'tg:arch-map-tg', 'traffic', 'listener → TG'),
    e('tg2', 'alb:arch-map-nlb', 'tg:arch-map-nlb-tg', 'traffic', 'listener → NLB TG'),
    e('tg3', 'tg:arch-map-tg', 'ecs-svc:api/web', 'traffic', 'TG → ECS service'),
    e('svc1', 'ecs-svc:api/web', 'ecs:api', 'attach', 'service on cluster'),
    e('svc2', 'ecs-svc:api/web', 'subnet:app-a', 'attach', 'awsvpc subnet'),
    e('sn1', 'ec2:edge-a', 'subnet:public-a', 'attach', 'instance subnet'),
    e('t3', 'alb:arch-map-alb', 'ec2:edge-a', 'traffic', 'TG health'),
    e('t4', 'alb:arch-map-alb', 'ec2:edge-b', 'traffic', 'TG health'),
    e('t5', 'alb:arch-map-nlb', 'ec2:edge-c', 'traffic', 'TG health'),
    e('t5b', 'tg:arch-map-nlb-tg', 'ec2:edge-c', 'traffic', 'NLB TG registers edge'),
    e('t6', 'ec2:edge-a', 'ecs:api', 'traffic', 'edge → api'),
    e('t7', 'ec2:edge-b', 'ecs:worker', 'traffic', 'edge → worker'),
    e('t8', 'ecs:api', 'rds:app', 'traffic', 'SG → RDS'),
    e('t9', 'ecs:worker', 'rds:analytics', 'traffic', 'SG → RDS'),
    e('t10', 'ecs:jobs', 'sqs:jobs', 'traffic', 'SQS send'),
    e('t11', 'lambda:webhook', 's3:arch-map-uploads', 'traffic', 'PutObject'),
    e('t12', 'users', 's3:arch-map-static', 'traffic', 'public read'),
    e('i1', 'ecs:api', 'role:task', 'identity', 'taskRoleArn'),
    e('allow1', 'role:task', 'rds:shared', 'allow', 'IAM Allow rds:*'),
    e('allow2', 'role:task', 's3:arch-map-uploads', 'allow', 'IAM Allow s3:*'),
    e('allow3', 'role:task', 'sqs:jobs', 'allow', 'IAM Allow sqs:*'),
  ]
  return { name: 'platform', vpcLabel: 'arch-map-vpc', nodes, edges }
}

/** Classic 3-tier HA: R53 → ALB → ASG web (2 AZ) → ALB → ASG app → RDS + S3. */
function classicFixture(): Fixture {
  const vpc = 'vpc-classic'
  const nodes: ArchNode[] = [
    n('users', 'users', 'edge', 'Internet'),
    n('r53:classic', 'route53', 'edge', 'classic-3tier.awsbox.test'),
    n('s3:classic-static', 's3', 'edge', 'classic-3tier-static', { tenant: 'classic' }),
    n('igw:classic', 'igw', 'networking', 'classic-3tier-igw', {
      vpcId: vpc,
      band: 'public',
    }),
    n('alb:web', 'alb', 'networking', 'classic-3tier-web-alb', {
      vpcId: vpc,
      band: 'public',
    }),
    n('asg:web', 'asg', 'compute', 'classic-3tier-web-asg', { vpcId: vpc }),
    n('ec2:web-a', 'ec2', 'compute', 'classic-3tier-web-a', {
      vpcId: vpc,
      az: 'us-east-1a',
      band: 'public',
    }),
    n('ec2:web-b', 'ec2', 'compute', 'classic-3tier-web-b', {
      vpcId: vpc,
      az: 'us-east-1b',
      band: 'public',
    }),
    n('alb:app', 'alb', 'networking', 'classic-3tier-app-alb', {
      vpcId: vpc,
      band: 'app',
    }),
    n('asg:app', 'asg', 'compute', 'classic-3tier-app-asg', { vpcId: vpc }),
    n('ec2:app-a', 'ec2', 'compute', 'classic-3tier-app-a', {
      vpcId: vpc,
      az: 'us-east-1a',
      band: 'app',
    }),
    n('ec2:app-b', 'ec2', 'compute', 'classic-3tier-app-b', {
      vpcId: vpc,
      az: 'us-east-1b',
      band: 'app',
    }),
    n('rds:classic', 'rds', 'data', 'classic-3tier-db', {
      vpcId: vpc,
      az: 'us-east-1a',
    }),
  ]
  const edges: ArchEdge[] = [
    e('t1', 'users', 'r53:classic', 'traffic', 'DNS entry'),
    e('t2', 'r53:classic', 'alb:web', 'traffic', 'alias A → web ALB'),
    e('t3', 'r53:classic', 's3:classic-static', 'traffic', 'alias A → S3'),
    e('a1', 'igw:classic', 'alb:web', 'attach', 'IGW'),
    e('t4', 'alb:web', 'asg:web', 'traffic', 'TG → ASG'),
    e('t5', 'asg:web', 'ec2:web-a', 'attach', 'ASG instance'),
    e('t6', 'asg:web', 'ec2:web-b', 'attach', 'ASG instance'),
    e('t7', 'alb:web', 'ec2:web-a', 'traffic', 'TG health (direct)'),
    e('t8', 'alb:web', 'ec2:web-b', 'traffic', 'TG health (direct)'),
    e('t9', 'ec2:web-a', 'alb:app', 'traffic', 'web → app ALB'),
    e('t10', 'ec2:web-b', 'alb:app', 'traffic', 'web → app ALB'),
    e('t11', 'alb:app', 'asg:app', 'traffic', 'TG → ASG'),
    e('t12', 'asg:app', 'ec2:app-a', 'attach', 'ASG instance'),
    e('t13', 'asg:app', 'ec2:app-b', 'attach', 'ASG instance'),
    e('t14', 'ec2:app-a', 'rds:classic', 'traffic', 'SG → RDS'),
    e('t15', 'ec2:app-b', 'rds:classic', 'traffic', 'SG → RDS'),
  ]
  return { name: 'classic', vpcLabel: 'classic-3tier-vpc', nodes, edges }
}

/**
 * Org / CRM UI-stress smoke: dense outside-VPC sprawl + one in-VPC path.
 * Bounded (3 tenants) — full seed can be 12×; matrix only needs density.
 */
function orgFixture(): Fixture {
  const vpc = 'vpc-crm'
  const nodes: ArchNode[] = [
    n('users', 'users', 'edge', 'Internet'),
    n('igw:crm', 'igw', 'networking', 'crm-platform-igw', { vpcId: vpc }),
    n('alb:crm', 'alb', 'networking', 'crm-platform-alb', { vpcId: vpc }),
    n('lambda:edge', 'lambda', 'compute', 'crm-platform-edge', { vpcId: vpc }),
  ]
  const edges: ArchEdge[] = [
    e('t0', 'users', 'alb:crm', 'traffic', 'internet-facing'),
    e('a0', 'igw:crm', 'alb:crm', 'attach', 'IGW'),
    e('t1', 'alb:crm', 'lambda:edge', 'traffic', 'invoke'),
  ]

  for (let t = 1; t <= 3; t++) {
    const slug = `tenant-${String(t).padStart(4, '0')}`
    const tenant = `t${String(t).padStart(4, '0')}`
    for (let b = 1; b <= 4; b++) {
      const id = `s3:crm-${slug}-bkt-${b}`
      nodes.push(
        n(id, 's3', 'edge', `crm-${slug}-bkt-${b}`, { tenant }),
      )
    }
    for (let q = 0; q < 4; q++) {
      const names = ['events', 'jobs', 'mobile-push', 'dlq']
      const qn = names[q] ?? `q${q}`
      const id = `sqs:crm-${slug}-${qn}`
      nodes.push(n(id, 'sqs', 'messaging', `crm-${slug}-${qn}`, { tenant }))
    }
    const roleId = `role:crm-${slug}-lambda`
    nodes.push(n(roleId, 'iam-role', 'identity', `crm-${slug}-lambda`, { tenant }))
    for (let L = 1; L <= 2; L++) {
      const id = `lambda:crm-${slug}-fn-${L}`
      nodes.push(
        n(id, 'lambda', 'compute', `crm-${slug}-fn-${L}`, { tenant }),
      )
      edges.push(
        e(`i-${slug}-${L}`, id, roleId, 'identity', 'lambda role'),
        e(
          `allow-${slug}-${L}`,
          roleId,
          `s3:crm-${slug}-bkt-1`,
          'allow',
          'IAM Allow s3:*',
        ),
      )
    }
    for (let u = 1; u <= 3; u++) {
      nodes.push(
        n(
          `iam-user:crm-${slug}-staff-${u}`,
          'iam-user',
          'identity',
          `crm-${slug}-staff-${u}`,
          { tenant },
        ),
      )
    }
  }

  return { name: 'org', vpcLabel: 'crm-platform-vpc', nodes, edges }
}

function positionFingerprint(layout: MapLayout): string {
  return [...layout.positions.entries()]
    .map(([id, p]) => `${id}:${Math.round(p.x)},${Math.round(p.y)}`)
    .sort()
    .join('|')
}

function graphFingerprint(
  nodes: ArchNode[],
  edges: ArchEdge[],
  vpcLabel: string,
): string {
  const nodePart = nodes
    .map((n) => n.id)
    .sort()
    .join(',')
  const edgePart = edges
    .map((e) => e.id)
    .sort()
    .join(',')
  return `${vpcLabel}|${nodePart}|${edgePart}`
}

function assertNoOverlap(layout: MapLayout, seed: SeedName): void {
  const list = [...layout.positions.values()]
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]
      const b = list[j]
      if (!a || !b) continue
      if (boxesOverlap(a, b, OVERLAP_TOL)) {
        throw new Error(
          `${seed}: overlap ${a.id}@(${a.x},${a.y}) vs ${b.id}@(${b.x},${b.y})`,
        )
      }
    }
  }
}

function assertHullContainsVpcKids(
  layout: MapLayout,
  nodes: ArchNode[],
  seed: SeedName,
): void {
  const vpcKids = nodes.filter(
    (node) => node.kind !== 'vpc' && node.kind !== 'iam-allows' && inVpc(node),
  )
  if (vpcKids.length === 0) {
    if (layout.hull) {
      throw new Error(`${seed}: unexpected hull with no VPC kids`)
    }
    return
  }
  if (!layout.hull) {
    throw new Error(`${seed}: missing VPC hull for ${vpcKids.length} in-VPC nodes`)
  }
  const { x, y, w, h } = layout.hull
  for (const kid of vpcKids) {
    const p = layout.positions.get(kid.id)
    if (!p) {
      throw new Error(`${seed}: missing position for VPC kid ${kid.id}`)
    }
    const inside =
      p.x >= x - HULL_TOL &&
      p.y >= y - HULL_TOL &&
      p.x + NODE_W <= x + w + HULL_TOL &&
      p.y + NODE_H <= y + h + HULL_TOL
    if (!inside) {
      throw new Error(
        `${seed}: ${kid.id}@(${p.x},${p.y}) outside hull x=${x} y=${y} w=${w} h=${h}`,
      )
    }
  }
}

async function runSeed(fixture: Fixture): Promise<void> {
  const mind = edgesForMindMap(fixture.edges, fixture.nodes)
  const rawDrawable = fixture.nodes.filter(
    (node) => node.kind !== 'iam-allows' && node.kind !== 'vpc',
  )
  const rawIds = new Set(rawDrawable.map((node) => node.id))
  rawIds.add('users')
  const scoped = mind.filter((edge) => rawIds.has(edge.from) && rawIds.has(edge.to))
  const preferred = preferDetailedHops(scoped, rawDrawable)
  // ×N sibling collapse before ELK — org CRM twins densify without matrix (#917).
  const collapsed = collapseSiblingStacks(rawDrawable, preferred)
  const drawable = collapsed.nodes
  const layoutEdges = collapsed.edges
  if (fixture.name === 'org' && collapsed.stacksByCardId.size < 1) {
    throw new Error('org: expected ≥1 sibling ×N stack from CRM bkt/queue twins')
  }

  const fpGraph = graphFingerprint(drawable, layoutEdges, fixture.vpcLabel)
  const first = await layoutArchitectureMap(
    drawable,
    layoutEdges,
    fixture.vpcLabel,
  )
  const second = await layoutArchitectureMap(
    drawable,
    layoutEdges,
    fixture.vpcLabel,
  )

  assertNoOverlap(first, fixture.name)
  assertHullContainsVpcKids(first, drawable, fixture.name)

  if (fixture.name === 'platform') {
    const optionalKinds: ArchNodeKind[] = ['ecs-service', 'target-group', 'subnet']
    for (const kind of optionalKinds) {
      if (!drawable.some((node) => node.kind === kind)) {
        throw new Error(`${fixture.name}: missing optional kind ${kind}`)
      }
    }
  }

  const fp1 = positionFingerprint(first)
  const fp2 = positionFingerprint(second)
  if (fp1 !== fp2) {
    throw new Error(
      `${fixture.name}: layout fingerprint drifted across polls\n  a=${fp1}\n  b=${fp2}`,
    )
  }
  // Same graph fingerprint must keep skipping re-layout (page contract).
  if (graphFingerprint(drawable, layoutEdges, fixture.vpcLabel) !== fpGraph) {
    throw new Error(`${fixture.name}: graph fingerprint not stable`)
  }

  const azs = new Set(
    drawable.map((node) => node.az).filter((az): az is string => Boolean(az)),
  )
  console.log(
    `ok layout-matrix ${fixture.name} nodes=${drawable.length} edges=${layoutEdges.length} stacks=${collapsed.stacksByCardId.size} azs=${azs.size || 0} hull=${first.hull ? `${Math.round(first.hull.w)}x${Math.round(first.hull.h)}` : 'none'}`,
  )
}

async function main(): Promise<void> {
  const fixtures = [platformFixture(), classicFixture(), orgFixture()]
  for (const fixture of fixtures) {
    await runSeed(fixture)
  }
  console.log(`ok architecture-map layout matrix (${fixtures.length} seeds)`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
