/**
 * Pure unit for bin/architecture-map-topology-guard-smoke.sh — #913.
 * isAccountTopology shape guard + GET /_awsl/topology middleware method handling
 * against a fake Vite server. No LocalEmu, no browser.
 */
import { isAccountTopology } from '../src/lib/topologyGuard.ts'
import { singleFlight } from '../src/lib/singleFlight.ts'
import {
  DEFAULT_TOPOLOGY_DEADLINE_MS,
  TOPOLOGY_DEADLINE_ENV,
  topologyDeadlineMs,
  topologySnapshotPlugin,
  withTopologyDeadline,
} from '../topologySnapshotPlugin.ts'

let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) {
    failed += 1
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const valid = {
  nodes: [],
  edges: [],
  gaps: [],
  fetchedAt: '2026-01-01T00:00:00.000Z',
  fetchMs: 12,
}

check('guard: minimal valid', isAccountTopology(valid))
check(
  'guard: source server-snapshot',
  isAccountTopology({ ...valid, source: 'server-snapshot' }),
)
check(
  'guard: source client-fanout',
  isAccountTopology({ ...valid, source: 'client-fanout' }),
)
check(
  'guard: source undefined allowed',
  isAccountTopology({ ...valid, source: undefined }),
)
check('guard: unknown source rejected', !isAccountTopology({ ...valid, source: 'x' }))
check('guard: reach fact maps accepted', isAccountTopology({ ...valid, tgTargets: {}, tgTargetStates: {}, lbTags: {}, lbAttributes: {}, tgAttributes: {}, securityGroups: [] }))
for (const key of ['tgTargets', 'tgTargetStates', 'lbTags', 'lbAttributes', 'tgAttributes']) {
  check(`guard: ${key} must be an object`, !isAccountTopology({ ...valid, [key]: [] }))
}
check('guard: securityGroups must be an array', !isAccountTopology({ ...valid, securityGroups: {} }))
check('guard: null', !isAccountTopology(null))
check('guard: undefined', !isAccountTopology(undefined))
check('guard: string', !isAccountTopology('topology'))
check('guard: array', !isAccountTopology([]))
for (const key of ['nodes', 'edges', 'gaps', 'fetchedAt', 'fetchMs']) {
  const rest = Object.fromEntries(
    Object.entries(valid).filter(([k]) => k !== key),
  )
  check(`guard: missing ${key}`, !isAccountTopology(rest))
}
check('guard: nodes not array', !isAccountTopology({ ...valid, nodes: {} }))
check('guard: edges not array', !isAccountTopology({ ...valid, edges: 'x' }))
check('guard: gaps not array', !isAccountTopology({ ...valid, gaps: null }))
check(
  'guard: fetchMs not number',
  !isAccountTopology({ ...valid, fetchMs: '12' }),
)
check(
  'guard: fetchedAt not string',
  !isAccountTopology({ ...valid, fetchedAt: 0 }),
)

type Handler = (
  req: { url?: string; method?: string },
  res: FakeRes,
  next: (err?: unknown) => void,
) => Promise<void>

class FakeRes {
  statusCode = 0
  headers: Record<string, string> = {}
  body = ''
  setHeader(k: string, v: string): void {
    this.headers[k.toLowerCase()] = v
  }
  end(chunk?: string): void {
    this.body = chunk ?? ''
  }
}

function installMiddleware(
  loadModule: () => Promise<unknown>,
  timeoutMs?: number,
): Handler {
  const plugin = topologySnapshotPlugin(timeoutMs === undefined ? undefined : { timeoutMs })
  const hook = plugin.configureServer
  if (typeof hook !== 'function') {
    throw new Error('plugin.configureServer must be a function')
  }
  let captured: Handler | null = null
  const server = {
    middlewares: {
      use(fn: Handler): void {
        captured = fn
      },
    },
    ssrLoadModule: loadModule,
  }
  hook.call({}, server)
  if (!captured) throw new Error('plugin did not register middleware')
  return captured
}

async function call(
  handler: Handler,
  method: string,
  url: string,
): Promise<{ res: FakeRes; nexted: boolean }> {
  const res = new FakeRes()
  let nexted = false
  await handler({ url, method }, res, () => {
    nexted = true
  })
  return { res, nexted }
}

const okHandler = installMiddleware(async () => ({
  fetchAccountTopology: async () => valid,
}))

const get = await call(okHandler, 'GET', '/_awsl/topology')
check('GET 200', get.res.statusCode === 200, String(get.res.statusCode))
check(
  'GET json content-type',
  (get.res.headers['content-type'] ?? '').startsWith('application/json'),
)
check('GET no-store', get.res.headers['cache-control'] === 'no-store')
const getBody: unknown = JSON.parse(get.res.body || 'null')
check('GET body passes isAccountTopology', isAccountTopology(getBody))
check(
  'GET body tagged server-snapshot',
  isAccountTopology(getBody) && getBody.source === 'server-snapshot',
)

const getQs = await call(okHandler, 'GET', '/_awsl/topology?force=1')
check('GET with query string 200', getQs.res.statusCode === 200)

const head = await call(okHandler, 'HEAD', '/_awsl/topology')
check('HEAD 200', head.res.statusCode === 200, String(head.res.statusCode))
check('HEAD empty body', head.res.body === '')
check(
  'HEAD json content-type',
  (head.res.headers['content-type'] ?? '').startsWith('application/json'),
)

for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
  const r = await call(okHandler, method, '/_awsl/topology')
  check(`${method} 405`, r.res.statusCode === 405, String(r.res.statusCode))
  check(`${method} allow header`, r.res.headers.allow === 'GET, HEAD')
  check(`${method} not forwarded`, !r.nexted)
}

const other = await call(okHandler, 'POST', '/aws-iam/')
check('other path falls through', other.nexted && other.res.statusCode === 0)

const failing = installMiddleware(async () => {
  throw new Error('boom')
})
const bad = await call(failing, 'GET', '/_awsl/topology')
check('assembly failure 502', bad.res.statusCode === 502)
const badBody: unknown = JSON.parse(bad.res.body || 'null')
check(
  'assembly failure carries error',
  !!badBody &&
    typeof badBody === 'object' &&
    'error' in badBody &&
    badBody.error === 'boom',
)

const noFetch = installMiddleware(async () => ({}))
const missing = await call(noFetch, 'GET', '/_awsl/topology')
check('missing fetchAccountTopology 502', missing.res.statusCode === 502)

// --- deadline (#977) ---
check('deadline: default 10s', DEFAULT_TOPOLOGY_DEADLINE_MS === 10_000)
check('deadline: unset → default', topologyDeadlineMs({}) === DEFAULT_TOPOLOGY_DEADLINE_MS)
check('deadline: env honoured', topologyDeadlineMs({ [TOPOLOGY_DEADLINE_ENV]: '2500' }) === 2500)
for (const bad of ['', ' ', '0', '-5', 'abc', '1.5', '10s']) {
  check(
    `deadline: bad env ${JSON.stringify(bad)} → default`,
    topologyDeadlineMs({ [TOPOLOGY_DEADLINE_ENV]: bad }) === DEFAULT_TOPOLOGY_DEADLINE_MS,
  )
}

check('deadline: fast work resolves', (await withTopologyDeadline(Promise.resolve(7), 60_000)) === 7)
let fastReject = ''
try {
  await withTopologyDeadline(Promise.reject(new Error('early')), 60_000)
} catch (err) {
  fastReject = err instanceof Error ? err.message : String(err)
}
check('deadline: early rejection passes through', fastReject === 'early', fastReject)

const never = new Promise<never>(() => {})
const neverModule = async () => ({ fetchAccountTopology: () => never })

async function timedCall(handler: Handler): Promise<{ res: FakeRes; ms: number }> {
  const t0 = Date.now()
  const { res } = await call(handler, 'GET', '/_awsl/topology')
  return { res, ms: Date.now() - t0 }
}

function errorOf(body: string): string {
  const parsed: unknown = JSON.parse(body || 'null')
  return parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
    ? parsed.error
    : ''
}

const hung = await timedCall(installMiddleware(neverModule, 150))
check('deadline: never-resolving fan-out 502', hung.res.statusCode === 502, String(hung.res.statusCode))
check('deadline: 502 within budget', hung.ms >= 140 && hung.ms < 2000, `${hung.ms}ms`)
check(
  'deadline: 502 names the timeout',
  errorOf(hung.res.body) === 'topology load timed out after 150ms',
  hung.res.body,
)

process.env[TOPOLOGY_DEADLINE_ENV] = '120'
try {
  const viaEnv = await timedCall(installMiddleware(neverModule))
  check('deadline: env-sized 502', viaEnv.res.statusCode === 502 && viaEnv.ms < 2000, `${viaEnv.ms}ms`)
  check(
    'deadline: env-sized error',
    errorOf(viaEnv.res.body) === 'topology load timed out after 120ms',
    viaEnv.res.body,
  )
} finally {
  delete process.env[TOPOLOGY_DEADLINE_ENV]
}

const late = await timedCall(
  installMiddleware(async () => ({
    fetchAccountTopology: () =>
      new Promise((resolve) => setTimeout(() => resolve(valid), 300)),
  }), 100),
)
check('deadline: late result ignored (502)', late.res.statusCode === 502 && late.ms < 300, `${late.ms}ms`)
await new Promise((resolve) => setTimeout(resolve, 350))
check('deadline: late result does not rewrite response', late.res.statusCode === 502)

// --- single-flight recovery after a deadline (#977) ---
{
  const fresh: number[] = []
  const flight = singleFlight<number>((v) => fresh.push(v))
  let releaseHung: (v: number) => void = () => {}
  const hungRun = flight.run(() => new Promise<number>((resolve) => { releaseHung = resolve }))
  check('flight: joins current run', flight.run(() => Promise.resolve(99)) === hungRun)
  check('flight: abandon frees slot', flight.abandon())
  let releaseNext: (v: number) => void = () => {}
  const nextRun = flight.run(() => new Promise<number>((resolve) => { releaseNext = resolve }))
  check('flight: next run is fresh', nextRun !== hungRun)
  check('flight: second abandon refused while one abandoned run is alive', !flight.abandon())
  releaseHung(1)
  await hungRun
  check('flight: late abandoned result skips onFresh', fresh.length === 0, JSON.stringify(fresh))
  check('flight: late settle does not clear new slot', flight.run(() => Promise.resolve(98)) === nextRun)
  releaseNext(2)
  check('flight: fresh run resolves', (await nextRun) === 2 && fresh.join() === '2', JSON.stringify(fresh))
  check('flight: slot cleared after settle', flight.run(() => Promise.resolve(3)) !== nextRun)
}

{
  let healthy = false
  let calls = 0
  const flight = singleFlight<unknown>(() => {})
  const recovering = installMiddleware(async () => ({
    fetchAccountTopology: () =>
      flight.run(() => {
        calls += 1
        return healthy ? Promise.resolve(valid) : new Promise<never>(() => {})
      }),
    abandonTopologyInflight: () => flight.abandon(),
  }), 120)
  const first = await timedCall(recovering)
  check('recover: hung fan-out → 502', first.res.statusCode === 502 && first.ms < 2000, `${first.res.statusCode} ${first.ms}ms`)
  healthy = true
  const second = await timedCall(recovering)
  check('recover: next request after LocalEmu recovers → 200 (no restart)', second.res.statusCode === 200, `${second.res.statusCode} ${second.res.body.slice(0, 80)}`)
  check('recover: deadline started a fresh fan-out', calls === 2, String(calls))
}

{
  let calls = 0
  const flight = singleFlight<unknown>(() => {})
  const stuck = installMiddleware(async () => ({
    fetchAccountTopology: () =>
      flight.run(() => {
        calls += 1
        return new Promise<never>(() => {})
      }),
    abandonTopologyInflight: () => flight.abandon(),
  }), 60)
  for (let i = 0; i < 5; i += 1) await timedCall(stuck)
  check('bound: repeated timeouts keep ≤2 fan-outs alive', calls === 2, String(calls))
}
if (failed > 0) {
  console.error(`${failed} topology guard check(s) failed`)
  process.exit(1)
}
console.log('ok architecture-map topology guard + snapshot method handling')
