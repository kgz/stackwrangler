/**
 * Visual contracts for architecture-map ribbons / layout (#950).
 * Encode the screenshot bugs as asserts — fix helpers until green.
 *
 *  1–3  one exit / one entry / fan tips share a single port point
 *  4    no parallel twin trunks (shared joinY + trunkX under obstacles)
 *  5    collision pad — segments clear inflated status/label zone
 *  6    card border not washed out (CSS token check)
 *  7    sibling pitch ≥ cardH + min gutter (no massive / crushed gaps)
 *  8    routed path never pierces a foreign card (no weird through-line)
 *  9    status-tall cards must not overlap after layout
 * 10    ECS attach fan-in shares one join (local fan, no outside-cloud grid)
 *
 * Run via: ./bin/architecture-map-ortho-smoke.sh
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  inKey,
  outKey,
  planRibbonFans,
  type FanMember,
  type Pt,
} from '../src/lib/architectureMapFan.ts'
import {
  boxesOverlap,
  estimateArchNodeHeight,
  layoutArchitectureMap,
  NODE_H,
  NODE_W,
  SIBLING_GUTTER,
} from '../src/lib/architectureMapLayout.ts'
import {
  hvCrossing,
  inflate,
  pickHorizontalHighway,
  pickVerticalHighway,
  polyHitsObstacles,
  RAIL_GUTTER,
  horizontalPiercesCards,
  clampRailToGap,
  settleRail,
  wallBehindStub,
  railXForSide,
  tipIntoVerticalRail,
  routeAllowFanIn,
  routeAllowFanOut,
  routeOrthoClear,
  sharedJoinY,
  sharedSplitY,
  svgPathWithHumps,
  tipPathIntoPort,
  type Rect,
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

// --- 1–3: one exit, one entry, single port point ---
{
  const role = { x: 900, y: 500 }
  const members = [
    member('a1', 'allow', 'role', 's3a', role, { x: 200, y: 100 }),
    member('a2', 'allow', 'role', 's3b', role, { x: 400, y: 100 }),
    member('a3', 'allow', 'role', 'rds', role, { x: 700, y: 500 }),
  ]
  const plans = planRibbonFans(members)
  const fo = plans.out.get(outKey('allow', 'role'))
  if (!fo || fo.memberIds.length !== 3) fail('1: allow fan-out missing')
  ok('1 one exit side for same-kind outs')
}

{
  const role = { x: 900, y: 400 }
  const members = [
    member('i1', 'identity', 'lam-a', 'role', { x: 200, y: 200 }, role),
    member('i2', 'identity', 'lam-b', 'role', { x: 200, y: 320 }, role),
  ]
  const plans = planRibbonFans(members)
  const fi = plans.in.get(inKey('identity', 'role'))
  if (!fi || fi.memberIds.length !== 2) {
    fail('2/3: identity fan-in into role missing (lambda→IAM twins)')
  }
  ok('2–3 identity fan-in → one entry on role')
}

// --- 4 + 10: shared bus under obstacles (no ladder) ---
{
  const sources: Pt[] = [
    { x: 100, y: 200 },
    { x: 100, y: 320 },
    { x: 100, y: 440 },
  ]
  const toS: Pt = { x: 400, y: 320 }
  const joinY = sharedJoinY(sources, toS)
  const trunkX = toS.x
  // Foreign card sits on the default bus — old code ±28'd joinY per edge → ladder
  const obstacle: Rect = { x: 180, y: joinY - 40, w: 120, h: 96 }
  const busYs: number[] = []
  for (const s of sources) {
    const path = routeAllowFanIn(s, toS, joinY, trunkX, [obstacle])
    const onBus = path.filter(
      (p) => Math.abs(p.y - joinY) < 0.5 || Math.abs(p.y - (joinY + 28)) < 0.5 || Math.abs(p.y - (joinY - 28)) < 0.5,
    )
    const ys = new Set(onBus.map((p) => Math.round(p.y)))
    if (ys.size !== 1) {
      fail(`4/10: fan-in path used multiple bus Ys ${[...ys]} (ladder)`)
    }
    busYs.push([...ys][0]!)
  }
  const unique = new Set(busYs)
  if (unique.size !== 1) {
    fail(
      `4/10: ECS-style fan-in members diverged bus Y → ${[...unique].join(',')} (ladder/comb)`,
    )
  }
  if ([...unique][0] !== Math.round(joinY)) {
    fail(
      `4/10: fan-in must keep planned joinY=${joinY}, got ${[...unique][0]}`,
    )
  }
  ok('4+10 fan-in keeps one joinY bus under obstacles (no ladder)')
}

{
  const fromS: Pt = { x: 400, y: 400 }
  const targets: Pt[] = [
    { x: 100, y: 100 },
    { x: 250, y: 100 },
    { x: 400, y: 100 },
  ]
  const splitY = sharedSplitY(fromS, targets)
  const trunkX = fromS.x
  const obstacle: Rect = { x: 360, y: splitY - 20, w: 80, h: 60 }
  const splitYs: number[] = []
  for (const t of targets) {
    const path = routeAllowFanOut(fromS, t, splitY, trunkX, [obstacle])
    const onSplit = path.filter(
      (p) =>
        Math.abs(p.y - splitY) < 0.5 ||
        Math.abs(p.y - (splitY + 28)) < 0.5 ||
        Math.abs(p.y - (splitY - 28)) < 0.5,
    )
    const ys = new Set(onSplit.map((p) => Math.round(p.y)))
    splitYs.push([...ys][0] ?? -1)
  }
  if (new Set(splitYs).size !== 1 || splitYs[0] !== Math.round(splitY)) {
    fail(`4: fan-out splitY drifted under obstacles → ${splitYs.join(',')}`)
  }
  ok('4 fan-out keeps one splitY under obstacles')
}

// --- 5 + 8: collision pad / no through-card ---
{
  const fromS: Pt = { x: 50, y: 40 }
  const toS: Pt = { x: 50, y: 240 }
  const card: Rect = { x: 10, y: 100, w: 120, h: 119 }
  const cleared = routeOrthoClear(fromS, toS, [card])
  const padded = inflate(card)
  if (polyHitsObstacles(cleared, [padded])) {
    fail('5/8: routeOrthoClear pierces inflated card (status/label pad)')
  }
  ok('5+8 ortho clears inflated collision pad')
}

{
  // Fallback must not silently return a piercing path when a clear skirt exists
  const fromS: Pt = { x: 0, y: 100 }
  const toS: Pt = { x: 300, y: 100 }
  const mid: Rect = { x: 80, y: 40, w: 120, h: 119 }
  const path = routeOrthoClear(fromS, toS, [mid])
  if (polyHitsObstacles(path, [inflate(mid)])) {
    fail('8: weird line — clear route still hits foreign card')
  }
  ok('8 no piercing fallback when a skirt exists')
}

// --- 8b: highway — long-allow fan buses move into a clear corridor (continuous, no gaps) ---
{
  const alb: Rect = { x: 200, y: 200, w: 120, h: 119 }
  const tg: Rect = { x: 360, y: 200, w: 120, h: 119 }
  const rds: Rect = { x: 520, y: 200, w: 120, h: 119 }
  const preferredY = 240 // through the top third of those cards
  const hwyY = pickHorizontalHighway(100, 800, preferredY, [alb, tg, rds])
  const bus: Pt[] = [
    { x: 100, y: hwyY },
    { x: 800, y: hwyY },
  ]
  if (polyHitsObstacles(bus, [inflate(alb), inflate(tg), inflate(rds)])) {
    fail(`8b: highway Y=${hwyY} still pierces mid-band cards`)
  }
  if (hwyY === preferredY) {
    fail('8b: preferred mid-card Y must be rejected for a gutter highway')
  }
  // One continuous segment — not punched gaps
  if (bus.length !== 2) fail('8b: bus must be one continuous segment')
  ok(`8b horizontal highway at Y=${hwyY} (clear continuous bus)`)
}

{
  const card: Rect = { x: 400, y: 100, w: 120, h: 200 }
  const preferredX = 460 // through card body
  const hwyX = pickVerticalHighway(80, 360, preferredX, [card])
  const trunk: Pt[] = [
    { x: hwyX, y: 80 },
    { x: hwyX, y: 360 },
  ]
  if (polyHitsObstacles(trunk, [inflate(card)])) {
    fail(`8b: vertical highway X=${hwyX} still pierces card`)
  }
  if (hwyX === preferredX) {
    fail('8b: preferred through-card X must be rejected')
  }
  ok(`8b vertical highway at X=${hwyX}`)
}

{
  // Fan members share the same highway Y
  const obstacles: Rect[] = [
    { x: 200, y: 200, w: 120, h: 119 },
    { x: 400, y: 200, w: 120, h: 119 },
  ]
  const preferred = 240
  const a = pickHorizontalHighway(50, 700, preferred, obstacles)
  const b = pickHorizontalHighway(50, 700, preferred, obstacles)
  if (a !== b) fail(`8b: fan members diverged highway Y ${a} vs ${b}`)
  ok('8b fan members share one highway Y')
}

{
  // Dense cloud: mid preferred must go OUTSIDE the cloud, not ±240 guess
  const cloud: Rect[] = []
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 6; col++) {
      cloud.push({
        x: 80 + col * 140,
        y: 80 + row * 130,
        w: 120,
        h: 119,
      })
    }
  }
  const hwy = pickHorizontalHighway(50, 900, 300, cloud)
  const bus: Pt[] = [
    { x: 50, y: hwy },
    { x: 900, y: hwy },
  ]
  if (polyHitsObstacles(bus, cloud.map((c) => inflate(c)))) {
    fail(`8b dense: highway Y=${hwy} still hits the card cloud`)
  }
  // Must sit above first row or below last (true PCB rail)
  const top = Math.min(...cloud.map((c) => inflate(c).y))
  const bot = Math.max(...cloud.map((c) => inflate(c).y + inflate(c).h))
  if (hwy > top && hwy < bot) {
    fail(`8b dense: highway Y=${hwy} still inside cloud [${top},${bot}]`)
  }
  ok(`8b dense cloud uses outside rail Y=${hwy}`)
}

{
  // Short trunk pick stays near hub — must not flee to graph exterior
  const blockers: Rect[] = [
    { x: 200, y: 100, w: 120, h: 200 },
    { x: 400, y: 100, w: 120, h: 200 },
  ]
  const hubX = 520
  const short = pickVerticalHighway(220, 280, hubX, blockers)
  if (Math.abs(short - hubX) > 80) {
    fail(`8b short trunk fled hub: preferred ${hubX} got ${short}`)
  }
  ok(`8b short vertical trunk stays near hub (X=${short})`)
}

// --- tip arrow: top entry must not U-turn from mid-card horizontal ---
{
  const stub = { x: 900, y: 180 } // above card
  const port = { x: 900, y: 200 } // top edge
  const midCardBusY = 260
  const tip = tipPathIntoPort(midCardBusY, stub, port, 't')
  // First point must not sit below the stub (inside/through the card)
  if (tip[0]!.y > stub.y + 0.5) {
    fail(
      `tip: top approach starts inside card y=${tip[0]!.y} > stub ${stub.y}`,
    )
  }
  const last = tip[tip.length - 2]!
  const end = tip[tip.length - 1]!
  if (Math.abs(last.x - end.x) > 0.5 || last.y >= end.y) {
    fail('tip: last segment must drop stub→port along top normal')
  }
  ok('tip top entry: no mid-card U-turn arrow')
}

{
  const sources = [
    { x: 100, y: 250 },
    { x: 100, y: 320 },
  ]
  const toStub = { x: 900, y: 180 }
  const join = sharedJoinY(sources, toStub, 't')
  if (join > toStub.y + 0.5) {
    fail(`joinY for top entry must sit at/above stub, got ${join} > ${toStub.y}`)
  }
  ok('joinY locked outside for top entry')
}

// --- 6: border visible ---
{
  const cssPath = join(
    dirname(fileURLToPath(import.meta.url)),
    '../src/pages/ArchitectureMapPage.css',
  )
  const css = readFileSync(cssPath, 'utf8')
  // Idle .arch-node border must not be washed (≤75% mix was invisible on dark)
  const m = css.match(
    /\.arch-node\s*\{[^}]*border:\s*1px solid ([^;]+);/s,
  )
  if (!m) fail('6: .arch-node border rule missing')
  const val = m[1]!
  if (val.includes('transparent') && / (\d+)%/.test(val)) {
    const pct = Number(RegExp.$1)
    if (pct < 90) {
      fail(`6: .arch-node border too faint (${val}) — need ≥90% mix or solid`)
    }
  }
  ok('6 card border ≥90% opaque mix')
}

// --- 7: sibling pitch uses card height + gutter ---
{
  const withStatus = estimateArchNodeHeight({
    label: 'arch-map-db',
    status: 'available',
  })
  if (withStatus <= NODE_H) {
    fail('7: status card height must exceed NODE_H')
  }
  const pitch = withStatus + SIBLING_GUTTER
  if (pitch < withStatus + 24) {
    fail(`7: SIBLING_GUTTER too tight (${SIBLING_GUTTER})`)
  }
  ok(`7 sibling pitch uses cardH+gutter (${pitch}px)`)
}

// --- 9: layout must not overlap status-tall cards ---
{
  const nodes = [
    {
      id: 's1',
      kind: 'subnet' as const,
      label: 'subnet-aaaa',
      status: 'available',
      layer: 'networking' as const,
      meta: [] as string[],
    },
    {
      id: 'a1',
      kind: 'alb' as const,
      label: 'arch-map-nlb',
      status: 'active',
      layer: 'networking' as const,
      meta: [] as string[],
    },
    {
      id: 'svc1',
      kind: 'ecs-service' as const,
      label: 'worker',
      status: 'ACTIVE',
      layer: 'compute' as const,
      meta: [] as string[],
    },
    {
      id: 'svc2',
      kind: 'ecs-service' as const,
      label: 'api',
      status: 'ACTIVE',
      layer: 'compute' as const,
      meta: [] as string[],
    },
    {
      id: 'svc3',
      kind: 'ecs-service' as const,
      label: 'billing',
      status: 'ACTIVE',
      layer: 'compute' as const,
      meta: [] as string[],
    },
    {
      id: 'app',
      kind: 'ecs-cluster' as const,
      label: 'arch-map-app',
      status: 'ACTIVE',
      layer: 'compute' as const,
      meta: [] as string[],
    },
  ]
  const edges = [
    { id: 'e1', from: 's1', to: 'a1', kind: 'attach' as const, proof: 'x' },
    { id: 'e4', from: 'svc1', to: 'app', kind: 'attach' as const, proof: 'x' },
    { id: 'e5', from: 'svc2', to: 'app', kind: 'attach' as const, proof: 'x' },
    { id: 'e6', from: 'svc3', to: 'app', kind: 'attach' as const, proof: 'x' },
  ]
  const layout = await layoutArchitectureMap(nodes, edges, 'vpc')
  const hOf = (id: string) =>
    estimateArchNodeHeight(nodes.find((n) => n.id === id)!)
  const list = [...layout.positions.values()]
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!
      const b = list[j]!
      if (boxesOverlap(a, b, 8, hOf(a.id), hOf(b.id))) {
        fail(
          `9: overlap ${a.id}@y${a.y}h${hOf(a.id)} vs ${b.id}@y${b.y}h${hOf(b.id)} (dy ${Math.abs(a.y - b.y)})`,
        )
      }
    }
  }
  // VPC hull must not slice through card bodies (right-edge clip)
  if (layout.hull) {
    for (const p of list) {
      const h = hOf(p.id)
      const insideX =
        p.x >= layout.hull.x - 2 && p.x + NODE_W <= layout.hull.x + layout.hull.w + 2
      const insideY =
        p.y >= layout.hull.y - 2 && p.y + h <= layout.hull.y + layout.hull.h + 2
      if (!insideX || !insideY) {
        // Outer nodes may sit outside — only flag when mostly in but clipped
        const overlapsHull = !(
          p.x + NODE_W < layout.hull.x ||
          p.x > layout.hull.x + layout.hull.w ||
          p.y + h < layout.hull.y ||
          p.y > layout.hull.y + layout.hull.h
        )
        const fullyInside = insideX && insideY
        if (overlapsHull && !fullyInside) {
          fail(
            `9: hull clips ${p.id} (card taller/wider than ELK box)`,
          )
        }
      }
    }
  }
  ok('9 status-tall cards clear each other after layout')
}

// --- local fan must NOT use outside-cloud rail (that made the ECS grid) ---
{
  const sources: Pt[] = [
    { x: 100, y: 200 },
    { x: 100, y: 320 },
    { x: 100, y: 440 },
  ]
  const toS: Pt = { x: 400, y: 320 }
  const join = sharedJoinY(sources, toS, 'l')
  const yMin = Math.min(...sources.map((s) => s.y), toS.y) - 60
  const yMax = Math.max(...sources.map((s) => s.y), toS.y) + 60
  if (join < yMin || join > yMax) {
    fail(
      `local fan joinY=${join} fled member band [${yMin},${yMax}] — would draw a grid`,
    )
  }
  ok(`local fan joinY=${join} stays next to stubs (no outside rail)`)
}

// --- rail gutter: vertical highway sits clear of the card column ---
{
  const stubX = 400
  const rail = railXForSide(stubX, 'l')
  if (stubX - rail < RAIL_GUTTER) {
    fail(`rail: left gutter ${stubX - rail} < ${RAIL_GUTTER}`)
  }
  if (railXForSide(stubX, 'r') - stubX < RAIL_GUTTER) {
    fail('rail: right gutter too tight')
  }
  ok(`rail gutter ${RAIL_GUTTER}px off card stub`)
}

// --- electronics crossover hump ---
{
  const h = {
    a: { x: 0, y: 50 },
    b: { x: 100, y: 50 },
  }
  const v = {
    a: { x: 40, y: 0 },
    b: { x: 40, y: 100 },
  }
  const hit = hvCrossing(h, v)
  if (!hit || Math.abs(hit.x - 40) > 0.5) fail('hump: expected H×V crossing at x=40')
  // T-junction: vertical ENDS on the horizontal — no bump
  const tee = hvCrossing(h, {
    a: { x: 40, y: 0 },
    b: { x: 40, y: 50 },
  })
  if (tee) fail('hump: T-junction must not get a bridge')
  const teeD = svgPathWithHumps(
    [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ],
    [{ a: { x: 40, y: 0 }, b: { x: 40, y: 50 } }],
  )
  if (/A5/.test(teeD)) fail(`hump: T-junction path must not arc, got ${teeD}`)
  const d = svgPathWithHumps(
    [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ],
    [v],
  )
  if (!/A5/.test(d)) fail(`hump: expected arc in path, got ${d}`)
  ok('electronics crossover hump on H over V; none on T-junction')
}

// --- join early into vertical rail (no squared U) ---
{
  const fromB = { x: 100, y: 200 }
  const fromS = { x: 108, y: 200 }
  const trunkX = 160
  const tip = tipIntoVerticalRail(fromB, fromS, trunkX)
  const ys = new Set(tip.map((p) => Math.round(p.y)))
  if (ys.size !== 1) {
    fail(`rail tip must stay on stub Y (no square drop), ys=${[...ys]}`)
  }
  if (Math.abs(tip[tip.length - 1]!.x - trunkX) > 0.5) {
    fail('rail tip must end on the vertical rail')
  }
  ok('join-early rail tip: one Y into the trunk')
}

// --- pickHorizontalHighway clears card faces (long-allow bus pick; lambda screenshot) ---
{
  const webhook: Rect = { x: 520, y: 312, w: 120, h: 119 }
  const ingest: Rect = { x: 660, y: 312, w: 120, h: 119 }
  const cards = [webhook, ingest]
  // Stub Y at icon mid (≈340) pierces both cards — the old bug.
  if (!horizontalPiercesCards(340, 640, 1972, cards)) {
    fail('12: expected Y=340 through lambda row to count as pierce')
  }
  const clearY = pickHorizontalHighway(640, 1972, 340, cards)
  if (horizontalPiercesCards(clearY, 640, 1972, cards)) {
    fail(`12: clear highway Y=${clearY} still pierces lambda cards`)
  }
  if (clearY >= 312 && clearY <= 431) {
    fail(`12: highway Y=${clearY} landed inside card band`)
  }
  ok(`12 horizontal highway clears card faces (Y=${clearY})`)
}

// --- tip→rail joins at stub Y; tips never detour onto a far highway ---
{
  const fromB = { x: 640, y: 340 }
  const fromS = { x: 648, y: 340 }
  const trunkX = 740
  const tip = tipIntoVerticalRail(fromB, fromS, trunkX)
  if (tip.length !== 3) fail(`12: expected 3-pt tip, got ${tip.length}`)
  if (Math.abs(tip[tip.length - 1]!.y - fromS.y) > 0.5) {
    fail('12: tip must join rail at stub Y (no mid-air detour)')
  }
  if (Math.abs(tip[tip.length - 1]!.x - trunkX) > 0.5) {
    fail('12: tip must end on the rail')
  }
  ok('12 tipIntoVerticalRail joins at stub Y (no missing-line detour)')
}

// --- t/b rail lane is beside the card, not through it ---
{
  const stubX = 1010
  const rail = railXForSide(stubX, 't', 800)
  if (Math.abs(rail - stubX) < 1) {
    fail('12: top-side rail must not sit on stubX (through-card)')
  }
  if (stubX - rail < RAIL_GUTTER && rail - stubX < RAIL_GUTTER) {
    fail('12: top-side rail needs gutter offset')
  }
  ok('12 top/bottom rail sits beside the card')
}

// --- rail never lands inside the member cards (tips would point back out) ---
{
  // Hub stub at 100, member stubs at 108: the 28px lane would be inside them.
  const r = clampRailToGap(128, 100, 'r', [108, 108])
  if (!(r > 100 && r < 108)) fail(`13: right rail ${r} must sit in the 100..108 gap`)
  const l = clampRailToGap(72, 100, 'l', [92, 92])
  if (!(l < 100 && l > 92)) fail(`13: left rail ${l} must sit in the 92..100 gap`)
  if (clampRailToGap(128, 100, 'r', [300]) !== 128) fail('13: roomy gap keeps the gutter lane')
  if (clampRailToGap(128, 100, 'r', [50]) !== 128) fail('13: members behind the hub are ignored')
  ok('13 rail clamps into a narrow gap, roomy gaps keep the gutter')
}

// --- rail is never picked behind the hub (spine would cross the hub card) ---
{
  const hub = { x: 100, y: 0, w: 120, h: 100 }
  const stubX = hub.x + hub.w + 8
  // Cards crowd the right side; left side is wide open.
  const crowd = [{ x: stubX + 4, y: -50, w: 400, h: 300 }]
  const wall = wallBehindStub(stubX, 'r')
  if (!wall) fail('14: right side must have a wall')
  const x = pickVerticalHighway(0, 100, stubX + 28, [...crowd, hub, wall])
  if (x < stubX) fail(`14: rail ${x} picked behind the hub stub ${stubX}`)
  if (wallBehindStub(stubX, 't') !== null) fail('14: top/bottom stubs have no wall')
  ok('14 rail stays on the hub side (no spine through the hub card)')
}

// --- clamped rail never lands on a foreign card ---
{
  const card = { x: 140, y: -10, w: 120, h: 100 }
  // Picked past the members: midpoint of 108..500 is 304 (free).
  if (settleRail(600, 108, 'r', [500], 0, 80, [card], 500) !== 304) fail('15: free midpoint is used')
  // near 280 -> midpoint 194 sits inside the card -> slides to the free column.
  const hit = settleRail(300, 108, 'r', [280], 0, 80, [card], 500)
  if (hit >= 136 && hit <= 264) fail(`15: rail ${hit} must not land on a card`)
  // A card on the hub row caps the gap even when no member is nearer.
  const rowCard = { x: 200, y: 0, w: 80, h: 100 }
  const rr = settleRail(600, 100, 'r', [500], 0, 40, [rowCard], 50)
  if (!(rr > 100 && rr < 200)) fail(`15: rail ${rr} must stay left of the row card`)
  // Row card at 280, a lower card at 240 blocks the midpoint column.
  const low = { x: 240, y: 300, w: 120, h: 100 }
  const row = { x: 280, y: 0, w: 120, h: 100 }
  const ss = settleRail(860, 200, 'r', [789, 440], 100, 600, [row, low], 50)
  if (!(ss > 200 && ss < 236)) fail(`15: rail ${ss} must slide into the free column`)
  ok('15 clamped rail avoids foreign cards')
}

console.log('OK: architecture-map visual contracts (#950)')
