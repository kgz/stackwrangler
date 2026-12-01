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
import {
  inKey,
  outKey,
  planRibbonFans,
  type FanMember,
  type Pt,
} from '../src/lib/architectureMapFan.ts'
import { summarizeFanHighlights } from '../src/lib/architectureMapFanHighlight.ts'
import {
  fanOutRailTipYs,
  leafRailRunYs,
  railFanHighlight,
  railHasDeadOverhang,
  railYSpan,
  verticalRailPts,
} from '../src/lib/architectureMapRail.ts'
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

// 3b) Sources that also fan-out still get fan-in at the shared target
{
  const cluster = { x: 500, y: 400 }
  const subnet = { x: 700, y: 200 }
  const members = [
    member('a1', 'attach', 'svc-api', 'cluster', { x: 100, y: 200 }, cluster),
    member('a2', 'attach', 'svc-api', 'subnet', { x: 100, y: 200 }, subnet),
    member('b1', 'attach', 'svc-worker', 'cluster', { x: 100, y: 320 }, cluster),
    member('b2', 'attach', 'svc-worker', 'subnet', { x: 100, y: 320 }, subnet),
  ]
  const plans = planRibbonFans(members)
  // Each service fans out (2 attach outs) — must still fan-in at cluster
  if (!plans.out.has(outKey('attach', 'svc-api'))) {
    fail('3b: expected fan-out on svc-api')
  }
  const fi = plans.in.get(inKey('attach', 'cluster'))
  if (!fi || fi.memberIds.length !== 2) {
    fail('3b: cluster fan-in missing when sources also fan-out (→ N tips into card)')
  }
  ok('attach fan-in kept even when sources also fan-out')
}

// 3c) One source → one stub onto a shared rail (never two exits to the 1 line)
{
  const exits = new Set<string>()
  const claim = (nodeId: string, trunkX: number): boolean => {
    const k = `${nodeId}|${Math.round(trunkX)}`
    if (exits.has(k)) return false
    exits.add(k)
    return true
  }
  const trunkX = 200
  if (!claim('svc', trunkX)) fail('3c: first exit must claim')
  if (claim('svc', trunkX)) fail('3c: second exit from same node onto same rail')
  if (!claim('svc', trunkX + 80)) fail('3c: different rail still allowed')
  ok('one rail exit per source node')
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

// 10) Highlight matrix (TDD lock) — role fans to s3a/s3b/rds
{
  const edges = [
    { id: 'a-s3a', active: false },
    { id: 'a-s3b', active: false },
    { id: 'a-rds', active: false },
  ]

  // idle
  {
    const s = summarizeFanHighlights('out', 'role', edges, new Set())
    if (s.hubActive) fail('idle: hub must be inactive')
    if (s.runs.length) fail('idle: no :run overlays')
    if (s.stubs.some((t) => t.active)) fail('idle: stubs inactive')
    ok('highlight idle: trunk off, stubs off, no runs')
  }

  // hub (role) focused — all stubs active, no private runs
  {
    const focused = edges.map((e) => ({ ...e, active: true }))
    const s = summarizeFanHighlights(
      'out',
      'role',
      focused,
      new Set(['role']),
    )
    if (!s.hubActive) fail('hub focus: trunk/bus must be active')
    if (s.runs.length) fail('hub focus: must not emit :run overlays')
    if (!s.stubs.every((t) => t.active)) fail('hub focus: all stubs active')
    ok('highlight hub: trunk on, all stubs on, no runs')
  }

  // leaf (rds) focused — whole path: rail lit + that tip, not tip-only
  {
    const focused = edges.map((e) => ({
      ...e,
      active: e.id === 'a-rds',
    }))
    const s = summarizeFanHighlights(
      'out',
      'role',
      focused,
      new Set(['rds']),
    )
    if (!s.hubActive) fail('leaf focus: shared trunk/bus must light (whole path)')
    if (s.runs.length) fail('leaf focus: no private :run overlay')
    const tip = s.stubs.find((t) => t.id === 'a-rds')
    if (!tip?.active) fail('leaf focus: a-rds tip must be active')
    if (s.stubs.some((t) => t.id !== 'a-rds' && t.active)) {
      fail('leaf focus: other stubs stay idle')
    }
    ok('highlight leaf: rail + tip lit (whole path)')
  }

  // fan-in leaf (one ECS service) focused — rail + that spur
  {
    const svcs = [
      { id: 's-api', active: true },
      { id: 's-worker', active: false },
    ]
    const s = summarizeFanHighlights(
      'in',
      'cluster',
      svcs,
      new Set(['svc-api']),
    )
    if (!s.hubActive) fail('fan-in leaf: cluster trunk must light')
    const tip = s.stubs.find((t) => t.id === 's-api')
    if (!tip?.active) fail('fan-in leaf: s-api spur must be active')
    ok('highlight fan-in leaf: rail + spur lit')
  }
}

// 11) Dead rail overhang — tip Ys from edges that actually draw on this rail
{
  // Source fans to cluster (fan-in at cluster) AND subnet (draws on fan-out rail)
  const members = [
    { toId: 'cluster', toStubY: 400 },
    { toId: 'subnet', toStubY: 200 },
  ]
  const fanInTargets = new Set(['cluster'])
  const tipYs = fanOutRailTipYs(members, fanInTargets)
  if (tipYs.includes(400)) {
    fail('11: fan-out rail must not include tip Y for fan-in target (dead overhang)')
  }
  if (!tipYs.includes(200)) fail('11: subnet tip Y missing')

  const exitY = 300
  const { y0, y1 } = railYSpan([exitY, ...tipYs])
  const rail = verticalRailPts(100, y0, y1)
  const railYs = rail.map((p) => p.y)
  if (railHasDeadOverhang(railYs, [exitY, ...tipYs])) {
    fail('11: rail span has dead overhang past junctions')
  }
  // Bug shape: including cluster Y=400 extends past real tip at 200
  const buggy = railYSpan([exitY, 200, 400])
  if (!railHasDeadOverhang([buggy.y0, buggy.y1], [exitY, 200])) {
    fail('11: expected dead overhang when rail includes undrawn tip Y')
  }
  ok('11 dead overhang: fan-out rail only spans drawn tips')

  // Hover leaf: rail + that tip, not every tip
  const h = railFanHighlight({
    hubId: 'svc',
    focusIds: new Set(['subnet']),
    tips: [
      { edgeId: 'e-subnet', leafId: 'subnet' },
      { edgeId: 'e-other', leafId: 'other' },
    ],
  })
  if (!h.railActive) fail('11: leaf hover must light the path')
  if (h.hubFocused) fail('11: leaf hover is not hub focus')
  if (!h.activeTipEdgeIds.includes('e-subnet')) {
    fail('11: leaf tip must light')
  }
  if (h.activeTipEdgeIds.includes('e-other')) {
    fail('11: unrelated tip must stay dim')
  }
  const run = leafRailRunYs(300, 200)
  if (run.y0 !== 200 || run.y1 !== 300) {
    fail('11: leaf rail run must be hub port Y ↔ leaf tip Y only')
  }
  if (railHasDeadOverhang([run.y0, run.y1], [300, 200])) {
    fail('11: leaf run must not overhang tip/port')
  }
  ok('11 hover: leaf tip + tip↔hub run (not full multi-drop rail)')

  // Replicate Connectors bug: naive tipYs = all stubs → dead overhang when a
  // sibling target is claimed by fan-in (drawn elsewhere).
  {
    const exitY = 280
    const drawnTipY = 190
    const fanInOnlyTipY = 410
    const naive = railYSpan([exitY, drawnTipY, fanInOnlyTipY])
    if (!railHasDeadOverhang([naive.y0, naive.y1], [exitY, drawnTipY])) {
      fail('11 replicate: naive all-stub span must overhang past last drawn T')
    }
    const fixedTips = fanOutRailTipYs(
      [
        { toId: 'subnet', toStubY: drawnTipY },
        { toId: 'cluster', toStubY: fanInOnlyTipY },
      ],
      new Set(['cluster']),
    )
    const fixed = railYSpan([exitY, ...fixedTips])
    const rail = verticalRailPts(120, fixed.y0, fixed.y1)
    if (railHasDeadOverhang(rail.map((p) => p.y), [exitY, drawnTipY])) {
      fail('11 replicate: filtered tipYs must not overhang')
    }
    if (Math.max(...rail.map((p) => p.y)) > drawnTipY + 1 && exitY < drawnTipY) {
      fail('11 replicate: rail must end at last drawn tip/exit')
    }
    ok('11 replicate: dead overhang from fan-in sibling tip Y')
  }

  // Fan-in rail must reach the hub port Y (not float below the port T).
  {
    const stubYs = [1150, 1297, 1444, 1591]
    const hubPortY = 907
    const disconnected = railYSpan(stubYs)
    if (
      !railHasDeadOverhang(
        [disconnected.y0, disconnected.y1],
        [...stubYs, hubPortY],
      )
    ) {
      // rail is a subset of junctions — check the inverse: port not on rail
      if (hubPortY >= disconnected.y0 - 1 && hubPortY <= disconnected.y1 + 1) {
        fail('11 fan-in: expected hub port outside stub-only span')
      }
    }
    const fixed = railYSpan([...stubYs, hubPortY])
    if (fixed.y0 > hubPortY + 1) {
      fail('11 fan-in: rail must extend up to hub port Y')
    }
    if (railHasDeadOverhang([fixed.y0, fixed.y1], [...stubYs, hubPortY])) {
      fail('11 fan-in: rail with port Y must not overhang junctions')
    }
    ok('11 fan-in: rail spans stubs + hub port (connected T)')
  }
}

console.log('OK: architecture-map fan contracts (#950)')
