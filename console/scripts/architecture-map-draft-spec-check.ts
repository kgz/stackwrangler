/**
 * Pure unit + local HTTP round-trip for bin/architecture-map-draft-spec-smoke.sh — #932.
 * Real middleware on a throwaway node:http server, fixture topology instead of
 * LocalEmu. No LocalEmu, no browser, no AWS.
 */
import { readFileSync } from 'node:fs'
import {
  createServer,
  request,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { createServer as createViteServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { draftSpecPlugin } from '../draftSpecPlugin.ts'
import {
  baselineFromTopology,
  DEFAULT_GUARDRAILS,
  parseDraftIntent,
} from '../src/lib/draftSpec.ts'
import { isAccountTopology } from '../src/lib/topologyGuard.ts'
import { validateAgainstSchema } from './lib/miniJsonSchema.ts'

let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) {
    failed += 1
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function readJson(rel: string): unknown {
  return JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'))
}

const schema = readJson('../../docs/schemas/architecture-map-draft-spec.schema.json')
const fixture = readJson('../../testdata/architecture-map/draft-spec.fixture.json')
const topoFixture = readJson('../../testdata/architecture-map/draft-spec-topology.fixture.json')

if (!isAccountTopology(topoFixture)) throw new Error('topology fixture malformed')

// --- parser ---
const parsed = parseDraftIntent(fixture)
check('parse: fixture valid', parsed.ok, parsed.ok ? '' : parsed.errors.join('; '))

if (!parsed.ok) throw new Error('fixture must parse')
const intent = parsed.value
const delta = intent.draft_delta
const firstConn = delta.added_connections[0]
if (!firstConn) throw new Error('fixture needs a connection')

function rejects(name: string, input: unknown, want: string): void {
  const r = parseDraftIntent(input)
  check(`parse: ${name} rejected`, !r.ok)
  check(
    `parse: ${name} names the problem`,
    !r.ok && r.errors.some((e) => e.includes(want)),
    r.ok ? 'accepted' : r.errors.join('; '),
  )
}

function withConnection(patch: Record<string, unknown>): unknown {
  return {
    ...intent,
    draft_delta: {
      ...delta,
      added_connections: [{ ...firstConn, ...patch }],
    },
  }
}

rejects('non-object', 'nope', 'body must be an object')
rejects('missing delta', { ...intent, draft_delta: undefined }, 'draft_delta')
rejects('bad relation', withConnection({ relation: 'teleport' }), 'relation must be one of')
rejects(
  'unknown draft ref',
  withConnection({ to: { scope: 'draft', id: 'ghost' } }),
  'unknown draft ref "ghost"',
)
rejects(
  'duplicate ref',
  {
    ...intent,
    draft_delta: {
      ...delta,
      added_resources: delta.added_resources.map((r) => ({ ...r, ref: 'd-queue' })),
    },
  },
  'is duplicated',
)
rejects(
  'placement unknown ref',
  {
    ...intent,
    draft_delta: { ...delta, placement: [{ ref: 'ghost' }] },
  },
  'unknown draft ref "ghost"',
)

// --- baseline ---
const baseline = baselineFromTopology(topoFixture)
check('baseline: ok status', baseline.status === 'ok' && baseline.source === 'topology-snapshot')
check(
  'baseline: map chrome (users / iam-allows) dropped',
  !baseline.resources.some((r) => r.kind === 'users' || r.kind === 'iam-allows'),
)
check('baseline: 4 resources', baseline.resources.length === 4, String(baseline.resources.length))
check(
  'baseline: role with arn',
  baseline.roles.length === 1 &&
    baseline.roles[0]?.arn === 'arn:aws:iam::000000000000:role/task-role',
)
check(
  'baseline: edges to dropped nodes skipped',
  baseline.connections.length === 1 && baseline.connections[0]?.relation === 'attach',
  JSON.stringify(baseline.connections),
)
const bastion = baseline.resources.find((r) => r.id === 'ec2:i-1')
check(
  'baseline: placement vpc/az/subnet',
  bastion?.vpc_id === 'vpc-0a1b2c' &&
    bastion.az === 'us-east-1a' &&
    bastion.subnet_id === 'subnet-private-a',
)

// --- HTTP round trip ---
type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>

function installMiddleware(loadTopology: () => Promise<unknown>, timeoutMs?: number): Handler {
  const plugin = draftSpecPlugin({
    loadTopology: async () => {
      const topo = await loadTopology()
      if (!isAccountTopology(topo)) throw new Error('fixture topology malformed')
      return topo
    },
    timeoutMs,
  })
  const hook = plugin.configureServer
  if (typeof hook !== 'function') throw new Error('configureServer must be a function')
  let captured: Handler | null = null
  const fakeServer = {
    middlewares: {
      use(fn: Handler): void {
        captured = fn
      },
    },
  }
  const afterInternals = hook.call({}, fakeServer)
  if (typeof afterInternals !== 'function') {
    throw new Error('middleware must be added after Vite internals')
  }
  afterInternals()
  if (!captured) throw new Error('plugin did not register middleware')
  return captured
}

let topologyCalls = 0
let topologyDown = false
const handler = installMiddleware(async () => {
  topologyCalls += 1
  if (topologyDown) throw new Error('LocalEmu is down')
  return topoFixture
})

const server = createServer((req, res) => {
  void handler(req, res, () => {
    res.statusCode = 404
    res.end()
  })
})
await new Promise<void>((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve())
})
const addr = server.address()
if (!addr || typeof addr === 'string') throw new Error('no address')
const base = `http://127.0.0.1:${addr.port}`
const url = `${base}/api/draft/spec`

async function getSpec(): Promise<{ status: number; body: unknown }> {
  const r = await fetch(url)
  return { status: r.status, body: await r.json() }
}

function put(body: string): Promise<Response> {
  return fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
  })
}

try {
  const empty = await getSpec()
  check('empty: GET 200', empty.status === 200)
  check('empty: matches schema', validateAgainstSchema(schema, empty.body).length === 0,
    validateAgainstSchema(schema, empty.body).join('; '))
  check(
    'empty: inactive, no delta, no guardrails',
    isRecord(empty.body) &&
      isRecord(empty.body.draft) &&
      empty.body.draft.active === false &&
      isRecord(empty.body.draft_delta) &&
      Array.isArray(empty.body.draft_delta.added_resources) &&
      empty.body.draft_delta.added_resources.length === 0 &&
      Array.isArray(empty.body.guardrail_requirements) &&
      empty.body.guardrail_requirements.length === 0,
  )
  check('empty: never touches topology', topologyCalls === 0, String(topologyCalls))

  const head = await fetch(url, { method: 'HEAD' })
  check('HEAD 200 empty body', head.status === 200 && (await head.text()) === '')

  const badJson = await put('{nope')
  check('PUT invalid JSON 400', badJson.status === 400, String(badJson.status))
  const textPlain = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify(fixture),
  })
  check('PUT non-JSON content-type 415', textPlain.status === 415, String(textPlain.status))
  const noType = await fetch(url, { method: 'PUT', body: JSON.stringify(fixture) })
  check('PUT without JSON content-type 415', noType.status === 415, String(noType.status))
  const huge = await put(JSON.stringify({ name: 'x'.repeat(2 * 1024 * 1024) }))
  check('PUT oversized body 413', huge.status === 413, String(huge.status))
  const badDraft = await put(JSON.stringify({ draft_delta: { added_resources: [{ kind: 'sqs' }] } }))
  check('PUT invalid draft 422', badDraft.status === 422, String(badDraft.status))
  const stillEmpty = await getSpec()
  check(
    'rejected PUT leaves draft off',
    isRecord(stillEmpty.body) && isRecord(stillEmpty.body.draft) && stillEmpty.body.draft.active === false,
  )

  const ok = await put(JSON.stringify(fixture))
  check('PUT fixture 200', ok.status === 200, String(ok.status))

  const spec = await getSpec()
  check('round-trip: GET 200', spec.status === 200)
  const specErrors = validateAgainstSchema(schema, spec.body)
  check('round-trip: matches schema', specErrors.length === 0, specErrors.join('; '))
  check(
    'round-trip: draft active + named',
    isRecord(spec.body) &&
      isRecord(spec.body.draft) &&
      spec.body.draft.active === true &&
      spec.body.draft.name === 'orders queue + worker',
  )
  check(
    'round-trip: delta echoes fixture',
    isRecord(spec.body) &&
      JSON.stringify(spec.body.draft_delta) === JSON.stringify(delta),
  )
  check(
    'round-trip: baseline from topology',
    isRecord(spec.body) &&
      isRecord(spec.body.current_baseline) &&
      spec.body.current_baseline.status === 'ok' &&
      Array.isArray(spec.body.current_baseline.roles) &&
      spec.body.current_baseline.roles.length === 1,
  )
  const ids = isRecord(spec.body) && Array.isArray(spec.body.guardrail_requirements)
    ? spec.body.guardrail_requirements.map((g) => (isRecord(g) ? g.id : undefined))
    : []
  check(
    'round-trip: defaults + draft guardrails',
    DEFAULT_GUARDRAILS.every((g) => ids.includes(g.id)) && ids.includes('dlq-required'),
    JSON.stringify(ids),
  )

  topologyDown = true
  const degraded = await getSpec()
  check('baseline down: still 200', degraded.status === 200)
  check(
    'baseline down: flagged unavailable with error',
    isRecord(degraded.body) &&
      isRecord(degraded.body.current_baseline) &&
      degraded.body.current_baseline.status === 'unavailable' &&
      degraded.body.current_baseline.error === 'LocalEmu is down',
  )
  const degradedErrors = validateAgainstSchema(schema, degraded.body)
  check('baseline down: matches schema', degradedErrors.length === 0, degradedErrors.join('; '))
  topologyDown = false

  const patch = await fetch(url, { method: 'PATCH' })
  check('PATCH 405 + allow', patch.status === 405 && patch.headers.get('allow') === 'GET, HEAD, PUT, DELETE')
  const other = await fetch(`${base}/api/other`)
  check('other path falls through', other.status === 404)

  const del = await fetch(url, { method: 'DELETE' })
  check('DELETE 204', del.status === 204, String(del.status))
  const cleared = await getSpec()
  check(
    'cleared: back to empty',
    isRecord(cleared.body) &&
      isRecord(cleared.body.draft) &&
      cleared.body.draft.active === false &&
      validateAgainstSchema(schema, cleared.body).length === 0,
  )
} finally {
  server.close()
}

// --- baseline deadline (#977): LocalEmu hung, draft active ---
const hungHandler = installMiddleware(() => new Promise<never>(() => {}), 150)
const hungServer = createServer((req, res) => {
  void hungHandler(req, res, () => {
    res.statusCode = 404
    res.end()
  })
})
await new Promise<void>((resolve) => {
  hungServer.listen(0, '127.0.0.1', () => resolve())
})
const hungAddr = hungServer.address()
if (!hungAddr || typeof hungAddr === 'string') throw new Error('no address')
const hungUrl = `http://127.0.0.1:${hungAddr.port}/api/draft/spec`
try {
  const put = await fetch(hungUrl, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fixture),
  })
  check('hung baseline: PUT 200 (no topology on write)', put.status === 200, String(put.status))
  const t0 = Date.now()
  const r = await fetch(hungUrl, { signal: AbortSignal.timeout(5000) })
  const ms = Date.now() - t0
  const body: unknown = await r.json()
  check('hung baseline: GET 200', r.status === 200, String(r.status))
  check('hung baseline: answers within deadline', ms >= 140 && ms < 2000, `${ms}ms`)
  check(
    'hung baseline: unavailable with timeout error',
    isRecord(body) &&
      isRecord(body.current_baseline) &&
      body.current_baseline.status === 'unavailable' &&
      body.current_baseline.error === 'topology load timed out after 150ms',
    JSON.stringify(isRecord(body) ? body.current_baseline : body),
  )
  check(
    'hung baseline: draft still carried',
    isRecord(body) && isRecord(body.draft) && body.draft.active === true,
  )
  const hungErrors = validateAgainstSchema(schema, body)
  check('hung baseline: matches schema', hungErrors.length === 0, hungErrors.join('; '))
} finally {
  hungServer.close()
}

// --- real Vite dev servers ---
type RawResponse = {
  status: number
  contentType: string
  body: string
}

function rawRequest(
  port: number,
  method: string,
  path: string,
  opts: { host?: string; accept?: string | null; body?: string } = {},
): Promise<RawResponse> {
  return new Promise((resolve) => {
    const fail: RawResponse = { status: 0, contentType: '', body: '' }
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(opts.host ? { host: opts.host } : {}),
          ...(opts.accept ? { accept: opts.accept } : {}),
          ...(opts.body ? { 'content-type': 'application/json' } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            contentType: res.headers['content-type'] ?? '',
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    req.setTimeout(5000, () => req.destroy(new Error('no response in 5s')))
    req.on('error', () => resolve(fail))
    req.end(opts.body)
  })
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const ACCEPTS: Array<string | null> = [null, '*/*', 'text/html', 'application/json']
const label = (a: string | null) => (a === null ? 'no Accept' : `Accept ${a}`)

function listeningPort(server: Awaited<ReturnType<typeof createViteServer>>): number {
  const a = server.httpServer?.address()
  if (!a || typeof a === 'string') throw new Error('vite has no address')
  return a.port
}

const evil = 'evil.example:3977'
const payload = JSON.stringify(fixture)

// Console's own vite.config.ts: plugin is registered, Host is enforced.
const viteApp = await createViteServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('..', import.meta.url)),
  logLevel: 'silent',
  server: { port: 0, strictPort: false },
})
try {
  await viteApp.listen()
  const port = listeningPort(viteApp)
  // Server-side SDK clients for the topology fan-out must time out hung calls (#977).
  const emu: unknown = await viteApp.ssrLoadModule('/src/lib/emu.ts')
  const creds: unknown = isRecord(emu) && typeof emu.emuCreds === 'function' ? emu.emuCreds() : null
  const handler = isRecord(creds) ? creds.requestHandler : null
  check(
    'vite ssr: emuCreds bounds server-side SDK requests',
    isRecord(emu) &&
      isRecord(handler) &&
      typeof handler.requestTimeout === 'number' &&
      handler.requestTimeout > 0 &&
      handler.requestTimeout === emu.EMU_SERVER_REQUEST_TIMEOUT_MS &&
      typeof handler.connectionTimeout === 'number' &&
      handler.connectionTimeout > 0 &&
      handler.connectionTimeout === emu.EMU_SERVER_CONNECT_TIMEOUT_MS &&
      handler.throwOnRequestTimeout === true,
    JSON.stringify(handler),
  )
  const abandonHook: unknown = await viteApp.ssrLoadModule('/src/lib/topology.ts')
  check(
    'vite ssr: topology exposes abandonTopologyInflight',
    isRecord(abandonHook) && typeof abandonHook.abandonTopologyInflight === 'function',
  )
  const s3Mod: unknown = await viteApp.ssrLoadModule('/src/lib/s3.ts')
  const s3Cfg: unknown =
    isRecord(s3Mod) && isRecord(s3Mod.s3) && isRecord(s3Mod.s3.config) ? s3Mod.s3.config : null
  const s3MaxAttempts: unknown =
    isRecord(s3Cfg) && typeof s3Cfg.maxAttempts === 'function' ? await s3Cfg.maxAttempts() : null
  check('vite ssr: s3 client uses emuCreds maxAttempts=2', s3MaxAttempts === 2, String(s3MaxAttempts))

  // emuLimit: queued task of an aborted run skips without taking a slot (#977).
  if (isRecord(emu) && typeof emu.emuLimit === 'function') {
    const runLimit = emu.emuLimit
    const releaseHolders: Array<() => void> = []
    const holders: Array<Promise<unknown>> = []
    for (let i = 0; i < 12; i += 1) {
      holders.push(
        runLimit(() => new Promise<void>((resolve) => { releaseHolders.push(resolve) })),
      )
    }
    let queuedRan = false
    const ac = new AbortController()
    const queued: Promise<unknown> = runLimit(async () => {
      queuedRan = true
    }, ac.signal)
    ac.abort(new Error('aborted while queued'))
    let queuedErr = false
    try {
      await queued
    } catch {
      queuedErr = true
    }
    for (const rel of releaseHolders) rel()
    await Promise.all(holders)
    check('emuLimit: aborted queued task rejects immediately without running', queuedErr && !queuedRan)
  }
  const main = await rawRequest(port, 'GET', '/src/main.tsx', { host: evil })
  check('vite: bad Host refused on other paths', main.status === 403, String(main.status))
  for (const method of ['PUT', 'GET', 'HEAD', 'DELETE']) {
    for (const accept of ACCEPTS) {
      const r = await rawRequest(port, method, '/api/draft/spec', {
        host: evil,
        accept,
        body: method === 'PUT' ? payload : undefined,
      })
      check(`vite: bad Host ${method} (${label(accept)}) 403`, r.status === 403, String(r.status))
    }
  }
  for (const method of ['GET', 'HEAD']) {
    for (const accept of ACCEPTS) {
      const r = await rawRequest(port, method, '/api/draft/spec', { accept })
      check(`vite config: ${method} (${label(accept)}) 200`, r.status === 200, String(r.status))
      check(
        `vite config: ${method} (${label(accept)}) is JSON`,
        r.contentType.startsWith('application/json'),
        r.contentType,
      )
      if (method === 'GET') {
        const body = tryJson(r.body)
        check(
          `vite config: GET (${label(accept)}) empty spec`,
          isRecord(body) && isRecord(body.draft) && body.draft.active === false,
          r.body.slice(0, 60),
        )
      }
    }
  }
} finally {
  await viteApp.close()
}

// Same plugin on a real server with a fixture baseline: PUT then GET.
const viteFixture = await createViteServer({
  configFile: false,
  root: fileURLToPath(new URL('..', import.meta.url)),
  logLevel: 'silent',
  plugins: [
    draftSpecPlugin({
      loadTopology: async () => {
        if (!isAccountTopology(topoFixture)) throw new Error('fixture malformed')
        return topoFixture
      },
    }),
  ],
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
try {
  await viteFixture.listen()
  const port = listeningPort(viteFixture)
  const put = await rawRequest(port, 'PUT', '/api/draft/spec', { body: payload })
  check('vite fixture: PUT 200', put.status === 200, String(put.status))
  for (const method of ['GET', 'HEAD']) {
    for (const accept of ACCEPTS) {
      const r = await rawRequest(port, method, '/api/draft/spec', { accept })
      check(`vite fixture: ${method} (${label(accept)}) 200`, r.status === 200, String(r.status))
      check(
        `vite fixture: ${method} (${label(accept)}) is JSON`,
        r.contentType.startsWith('application/json'),
        r.contentType,
      )
      if (method === 'GET') {
        const body = tryJson(r.body)
        check(
          `vite fixture: GET (${label(accept)}) carries the draft`,
          isRecord(body) &&
            isRecord(body.draft) &&
            body.draft.active === true &&
            JSON.stringify(body.draft_delta) === JSON.stringify(delta) &&
            validateAgainstSchema(schema, body).length === 0,
          r.body.slice(0, 60),
        )
      }
    }
  }
  const evilGet = await rawRequest(port, 'GET', '/api/draft/spec', { host: evil })
  check('vite fixture: bad Host GET 403', evilGet.status === 403, String(evilGet.status))
  const del = await rawRequest(port, 'DELETE', '/api/draft/spec')
  check('vite fixture: DELETE 204', del.status === 204, String(del.status))
} finally {
  await viteFixture.close()
}

// the shipped schema must reject a malformed spec
const broken = validateAgainstSchema(schema, { schema_version: 2 })
check('schema: rejects malformed spec', broken.length > 0)

if (failed > 0) {
  console.error(`${failed} draft-spec check(s) failed`)
  process.exit(1)
}
console.log('ok architecture-map draft spec (parser, baseline, GET/PUT/DELETE /api/draft/spec round-trip)')
