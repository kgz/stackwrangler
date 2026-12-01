/**
 * Pure unit for obstacle-aware ortho routing (#950).
 * Run: yarn --cwd console exec tsx scripts/architecture-map-ortho-check.ts
 */
import {
  polyHitsObstacles,
  routeOrthoClear,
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

console.log('OK: architecture-map ortho clearance (#950)')
