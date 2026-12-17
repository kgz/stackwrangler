/**
 * Pure unit for obstacle-aware ortho routing (#950).
 * Run: yarn --cwd console exec tsx scripts/architecture-map-ortho-check.ts
 */
import {
  polyHitsObstacles,
  routeAllowFanIn,
  routeAllowFanOut,
  routeOrthoClear,
  sharedJoinY,
  sharedSplitY,
  segmentHitsRect,
  type Pt,
  type Rect,
} from '../src/lib/architectureMapOrtho.ts'

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

function ok(msg: string) {
  console.log(`ok  ${msg}`)
}

// Segment through a box must hit
{
  const box: Rect = { x: 40, y: 40, w: 120, h: 96 }
  if (!segmentHitsRect({ x: 100, y: 0 }, { x: 100, y: 200 }, box)) {
    fail('vertical through box should hit')
  }
  if (segmentHitsRect({ x: 0, y: 0 }, { x: 20, y: 0 }, box)) {
    fail('segment left of box should miss')
  }
  ok('segmentHitsRect through / clear')
}

// Default mid-X would pierce the obstacle; clear route must skirt it
{
  const fromS: Pt = { x: 50, y: 20 }
  const toS: Pt = { x: 50, y: 220 }
  const obstacle: Rect = { x: 10, y: 80, w: 120, h: 96 }
  const midDefault = [
    fromS,
    { x: 50, y: 20 },
    { x: 50, y: 220 },
    toS,
  ]
  // Direct vertical is fromS→toS
  if (!polyHitsObstacles([fromS, toS], [obstacle])) {
    fail('direct vertical should hit obstacle')
  }
  const cleared = routeOrthoClear(fromS, toS, [obstacle])
  if (polyHitsObstacles(cleared, [obstacle])) {
    fail(`routeOrthoClear still hits: ${JSON.stringify(cleared)}`)
  }
  if (cleared.length < 3) {
    fail('cleared path should bend around the box')
  }
  void midDefault
  ok('routeOrthoClear skirts vertical obstacle')
}

// Empty obstacles → simple mid path still works
{
  const p = routeOrthoClear({ x: 0, y: 0 }, { x: 100, y: 80 }, [])
  if (p.length < 2) fail('empty obstacles need a path')
  ok('routeOrthoClear with no obstacles')
}

// Fan-in: three sources share one trunk X
{
  const a: Pt = { x: 40, y: 30 }
  const b: Pt = { x: 160, y: 30 }
  const c: Pt = { x: 280, y: 30 }
  const to: Pt = { x: 400, y: 200 }
  const joinY = sharedJoinY([a, b, c], to)
  const trunkX = to.x
  const pa = routeAllowFanIn(a, to, joinY, trunkX)
  const pb = routeAllowFanIn(b, to, joinY, trunkX)
  const pc = routeAllowFanIn(c, to, joinY, trunkX)
  const trunkA = pa.filter((p) => Math.abs(p.x - trunkX) < 0.5)
  const trunkB = pb.filter((p) => Math.abs(p.x - trunkX) < 0.5)
  if (trunkA.length < 2 || trunkB.length < 2) {
    fail('fan-in should place segments on the shared trunk')
  }
  if (Math.abs(joinY - 54) > 1) {
    fail(`expected joinY≈54 under sources, got ${joinY}`)
  }
  void pc
  ok('routeAllowFanIn shares trunk')
}

// Fan-out: one trunk from source, then branch to targets
{
  const from: Pt = { x: 400, y: 200 }
  const a: Pt = { x: 40, y: 30 }
  const b: Pt = { x: 160, y: 30 }
  const c: Pt = { x: 280, y: 30 }
  const splitY = sharedSplitY(from, [a, b, c])
  const trunkX = from.x
  const pa = routeAllowFanOut(from, a, splitY, trunkX)
  const pb = routeAllowFanOut(from, b, splitY, trunkX)
  const trunkA = pa.filter((p) => Math.abs(p.x - trunkX) < 0.5)
  const trunkB = pb.filter((p) => Math.abs(p.x - trunkX) < 0.5)
  if (trunkA.length < 2 || trunkB.length < 2) {
    fail('fan-out should place segments on the shared trunk')
  }
  if (Math.abs(splitY - 176) > 1) {
    fail(`expected splitY≈176 above source, got ${splitY}`)
  }
  void c
  ok('routeAllowFanOut shares trunk')
}

console.log('OK: architecture-map ortho clearance (#950)')
