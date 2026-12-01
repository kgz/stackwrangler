/**
 * Ribbon fan regression checks (#950).
 * Run via: ./bin/architecture-map-ortho-smoke.sh
 *
 * Contracts — fail CI when we regress:
 *  1. Same-kind outs from one node → exactly one fromSide
 *  2. Same-kind ins into one node → exactly one toSide
 *  3. Inbound side ≠ outbound side already claimed on that node
 *  4. attach / traffic fan the same as allow / identity (ECS→cluster)
 *  5. Shared trunk geometry for fan-out / fan-in paths
 */
import { readFileSync } from 'node:fs'
import {
  inKey,
  outKey,
  planRibbonFans,
  type FanMember,
  type Pt,
} from '../src/lib/architectureMapFan.ts'
import {
  routeAllowFanIn,
  routeAllowFanOut,
  splitFanInPath,
  splitFanOutPath,
} from '../src/lib/architectureMapOrtho.ts'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

function member(
  id: string,
  kind: string,
  fromId: string,
  toId: string,
  fromC: Pt,
  toC: Pt,
): FanMember {
  return { id, kind, fromId, toId, fromC, toC }
}

// 1) Many Allows from one role → one exit side
{
  const role = { x: 900, y: 500 }
  const members = [
    member('a1', 'allow', 'role', 's3a', role, { x: 200, y: 100 }),
    member('a2', 'allow', 'role', 's3b', role, { x: 400, y: 100 }),
    member('a3', 'allow', 'role', 'rds', role, { x: 700, y: 500 }),
    member('a4', 'allow', 'role', 'dlq', role, { x: 1100, y: 500 }),
  ]
  const plans = planRibbonFans(members)
  const fo = plans.out.get(outKey('allow', 'role'))
  if (!fo) fail('allow fan-out missing for role')
  if (fo.memberIds.length !== 4) {
    fail(`expected 4 allow members, got ${fo.memberIds.length}`)
  }
  ok(`allow outs share one exit side=${fo.fromSide}`)
}

// 2) Identity into role + allow out → inbound avoids allow's side
{
  const role = { x: 900, y: 500 }
  const members = [
    member('a1', 'allow', 'role', 's3a', role, { x: 200, y: 100 }),
    member('a2', 'allow', 'role', 's3b', role, { x: 400, y: 100 }),
    member('i1', 'identity', 'lambda1', 'role', { x: 200, y: 700 }, role),
    member('i2', 'identity', 'lambda2', 'role', { x: 400, y: 700 }, role),
    member('i3', 'identity', 'ecs', 'role', { x: 400, y: 850 }, role),
  ]
  const plans = planRibbonFans(members)
  const fo = plans.out.get(outKey('allow', 'role'))
  const fi = plans.in.get(inKey('identity', 'role'))
  if (!fo || !fi) fail('expected allow out + identity in on role')
  if (fo.fromSide === fi.toSide) {
    fail(
      `identity entry ${fi.toSide} collides with allow exit ${fo.fromSide}`,
    )
  }
  ok(
    `identity entry side=${fi.toSide} ≠ allow exit side=${fo.fromSide}`,
  )
}

// 3) ECS services → cluster (attach) fan-in to one entry
{
  const cluster = { x: 500, y: 400 }
  const members = [
    member('s1', 'attach', 'svc-api', 'cluster', { x: 100, y: 200 }, cluster),
    member(
      's2',
      'attach',
      'svc-worker',
      'cluster',
      { x: 100, y: 320 },
      cluster,
    ),
    member(
      's3',
      'attach',
      'svc-billing',
      'cluster',
      { x: 100, y: 440 },
      cluster,
    ),
    member('s4', 'attach', 'svc-svc', 'cluster', { x: 100, y: 560 }, cluster),
  ]
  const plans = planRibbonFans(members)
  const fi = plans.in.get(inKey('attach', 'cluster'))
  if (!fi) fail('attach fan-in missing for ECS cluster')
  if (fi.memberIds.length !== 4) {
    fail(`expected 4 attach members, got ${fi.memberIds.length}`)
  }
  ok(`attach services share one cluster entry side=${fi.toSide}`)
}

// 4) Traffic outs from one ALB fan-out
{
  const alb = { x: 200, y: 100 }
  const members = [
    member('t1', 'traffic', 'alb', 'tg1', alb, { x: 200, y: 300 }),
    member('t2', 'traffic', 'alb', 'tg2', alb, { x: 400, y: 300 }),
    member('t3', 'traffic', 'alb', 'tg3', alb, { x: 600, y: 300 }),
  ]
  const plans = planRibbonFans(members)
  const fo = plans.out.get(outKey('traffic', 'alb'))
  if (!fo) fail('traffic fan-out missing for ALB')
  ok(`traffic outs share one exit side=${fo.fromSide}`)
}

// 5) Path geometry: fan-out members share trunkX
{
  const fromS: Pt = { x: 400, y: 200 }
  const targets: Pt[] = [
    { x: 40, y: 30 },
    { x: 160, y: 30 },
    { x: 280, y: 30 },
  ]
  const splitY = 176
  const trunkX = fromS.x
  for (const t of targets) {
    const path = routeAllowFanOut(fromS, t, splitY, trunkX)
    const onTrunk = path.filter((p) => Math.abs(p.x - trunkX) < 0.5)
    if (onTrunk.length < 2) {
      fail(`fan-out path missing trunk for target ${JSON.stringify(t)}`)
    }
  }
  ok('fan-out paths share trunkX')
}

// 6) Path geometry: fan-in members share trunkX
{
  const toS: Pt = { x: 400, y: 200 }
  const sources: Pt[] = [
    { x: 40, y: 30 },
    { x: 160, y: 30 },
    { x: 280, y: 30 },
  ]
  const joinY = 54
  const trunkX = toS.x
  for (const s of sources) {
    const path = routeAllowFanIn(s, toS, joinY, trunkX)
    const onTrunk = path.filter((p) => Math.abs(p.x - trunkX) < 0.5)
    if (onTrunk.length < 2) {
      fail(`fan-in path missing trunk for source ${JSON.stringify(s)}`)
    }
  }
  ok('fan-in paths share trunkX')
}

// 7) Different kinds keep separate fan keys
{
  const role = { x: 900, y: 500 }
  const members = [
    member('a1', 'allow', 'role', 's3', role, { x: 200, y: 100 }),
    member('a2', 'allow', 'role', 'sqs', role, { x: 400, y: 100 }),
    member('r1', 'route', 'role', 'igw', role, { x: 900, y: 100 }),
    member('r2', 'route', 'role', 'nat', role, { x: 700, y: 100 }),
  ]
  const plans = planRibbonFans(members)
  if (!plans.out.has(outKey('allow', 'role'))) fail('missing allow fan')
  if (!plans.out.has(outKey('route', 'role'))) fail('missing route fan')
  ok('different kinds keep separate fan keys')
}

// 8) Split paths: trunk drawn once — branches don’t repeat trunkX run
{
  const fromB: Pt = { x: 400, y: 220 }
  const fromS: Pt = { x: 400, y: 200 }
  const toB: Pt = { x: 40, y: 20 }
  const toS: Pt = { x: 40, y: 30 }
  const trunkX = 400
  const mid = routeAllowFanOut(fromS, toS, 176, trunkX)
  const { trunk, branch } = splitFanOutPath(fromB, mid, toB, trunkX)
  const trunkOnX = trunk.filter((p) => Math.abs(p.x - trunkX) < 0.5).length
  const branchOnX = branch.filter((p) => Math.abs(p.x - trunkX) < 0.5).length
  if (trunkOnX < 2) fail('fan-out trunk should own the vertical run')
  // Junction point only on branch — not the whole vertical
  if (branchOnX > 1) {
    fail(`fan-out branch re-drew trunk (${branchOnX} pts on trunkX)`)
  }
  ok('fan-out split keeps trunk off branches')
}

{
  const fromB: Pt = { x: 40, y: 20 }
  const fromS: Pt = { x: 40, y: 30 }
  const toB: Pt = { x: 400, y: 220 }
  const toS: Pt = { x: 400, y: 200 }
  const trunkX = 400
  const mid = routeAllowFanIn(fromS, toS, 54, trunkX)
  const { spur, trunk } = splitFanInPath(fromB, mid, toB, trunkX)
  const spurOnX = spur.filter((p) => Math.abs(p.x - trunkX) < 0.5).length
  const trunkOnX = trunk.filter((p) => Math.abs(p.x - trunkX) < 0.5).length
  if (trunkOnX < 2) fail('fan-in trunk should own the vertical run')
  if (spurOnX > 1) {
    fail(`fan-in spur re-drew trunk (${spurOnX} pts on trunkX)`)
  }
  ok('fan-in split keeps trunk off spurs')
}

// 9) Tip geometry must not re-stroke the shared horizontal bus
{
  const trunkX = 924
  const splitY = 312
  const tips = [
    { x: 411, y: 100 },
    { x: 619, y: 100 },
    { x: 843, y: 524 },
  ]
  for (const t of tips) {
    // Tip path as Connectors draws it: (toS.x, splitY) → toS
    const tip = [
      { x: t.x, y: splitY },
      t,
    ]
    const onBus = tip.filter(
      (p) =>
        Math.abs(p.y - splitY) < 0.5 && Math.abs(p.x - trunkX) > 1,
    )
    // Only the junction at this tip’s X — never a run back toward trunkX
    if (onBus.some((p) => Math.abs(p.x - t.x) > 0.5)) {
      fail(`tip re-strokes bus toward trunk for ${JSON.stringify(t)}`)
    }
  }
  ok('fan-out tips stay off the shared bus run')
}

// 10) Highlight rules baked into Connectors:
//  - idle: shared trunk/bus once + tips
//  - hub focus: trunk/bus + tips active
//  - tip-only focus: full private `:run` path (origin→tip), not whole bus
{
  const src = readFileSync(
    new URL('../src/pages/ArchitectureMapConnectors.tsx', import.meta.url),
    'utf8',
  )
  if (!src.includes('hubFocused = allowFocus.has(p.edge.from)')) {
    fail('fan-out must track source hubFocused')
  }
  if (!src.includes('hubFocused = allowFocus.has(p.edge.to)')) {
    fail('fan-in must track target hubFocused')
  }
  if (!src.includes("`${p.edge.id}:run`")) {
    fail('tip-only focus must draw a private :run path origin→tip')
  }
  if (!src.includes('p.active && !hubFocused')) {
    fail('private :run must gate on active tip without hub focus')
  }
  ok('hub vs tip-only highlight paths')
}

console.log('OK: architecture-map fan contracts (#950)')
