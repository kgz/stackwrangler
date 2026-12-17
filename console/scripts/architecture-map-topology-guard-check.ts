/**
 * Pure unit for bin/architecture-map-topology-guard-smoke.sh — #913.
 * isAccountTopology shape guard + GET /_awsl/topology middleware method handling
 * against a fake Vite server. No LocalEmu, no browser.
 */
import { isAccountTopology } from '../src/lib/topologyGuard.ts'
import { topologySnapshotPlugin } from '../topologySnapshotPlugin.ts'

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
): Handler {
  const plugin = topologySnapshotPlugin()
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

if (failed > 0) {
  console.error(`${failed} topology guard check(s) failed`)
  process.exit(1)
}
console.log('ok architecture-map topology guard + snapshot method handling')
