/**
 * Pure unit for bin/architecture-map-topology-browser-deadline-smoke.sh — #1000.
 * Browser fallback path of fetchAccountTopology: /_awsl/topology 502s, the
 * /aws-iam SDK fan-out hangs on a node:net fake LocalEmu → rejects with
 * TopologyUnreachableError within the deadline, and the next call starts fresh.
 * A 502 carrying code "topology_timeout" fails fast without any SDK calls;
 * 404 / uncoded or non-JSON 502 / network error still fall back to the fan-out;
 * a hung /_awsl/topology sits under the same deadline and a caller cancel aborts it.
 * No LocalEmu, no real browser (window is stubbed so topology.ts takes the
 * browser branch; Vite SSR loads the real topology/emu/singleFlight modules).
 */
import { createServer as createNetServer, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer, resolveConfig } from 'vite'
import { isAccountTopology } from '../src/lib/topologyGuard.ts'
import {
  DEFAULT_TOPOLOGY_DEADLINE_MS,
  parseTopologyDeadlineMs,
  TOPOLOGY_CANCEL_MESSAGE,
  TOPOLOGY_TIMEOUT_CODE,
  TopologyUnreachableError,
  unreachableFromSnapshotBody,
} from '../src/lib/topologyDeadline.ts'

let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) {
    failed += 1
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

check('parse: unset → default', parseTopologyDeadlineMs(undefined) === DEFAULT_TOPOLOGY_DEADLINE_MS)
check('parse: honoured', parseTopologyDeadlineMs(' 2500 ') === 2500)
for (const bad of ['', '0', '-1', '1.5', '10s']) {
  check(`parse: bad ${JSON.stringify(bad)} → default`, parseTopologyDeadlineMs(bad) === DEFAULT_TOPOLOGY_DEADLINE_MS)
}
{
  const err = new TopologyUnreachableError(250)
  check('error: names LocalEmu unreachable', err.message.startsWith('LocalEmu unreachable'), err.message)
  check('error: carries timeout', err.timeoutMs === 250 && err.name === 'TopologyUnreachableError')
  const fromServer = unreachableFromSnapshotBody({ error: 'topology load timed out after 9000ms', code: TOPOLOGY_TIMEOUT_CODE, timeoutMs: 9000 })
  check(
    'error: coded 502 body → unreachable with server message',
    fromServer?.timeoutMs === 9000 && fromServer.message.includes('topology load timed out after 9000ms'),
    fromServer?.message ?? 'null',
  )
  check('error: uncoded 502 body → fall back', unreachableFromSnapshotBody({ error: 'topology load timed out after 9000ms' }) === null)
  check('error: non-object body → fall back', unreachableFromSnapshotBody(null) === null)
}

{
  const prevServer = process.env.STACKWRANGLER_TOPOLOGY_TIMEOUT_MS
  const prevBrowser = process.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS
  const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
  const root = fileURLToPath(new URL('..', import.meta.url))
  const defineFor = async (): Promise<unknown> => {
    const cfg = await resolveConfig({ configFile, root, logLevel: 'silent' }, 'serve')
    return cfg.define?.['import.meta.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS']
  }
  try {
    delete process.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS
    delete process.env.STACKWRANGLER_TOPOLOGY_TIMEOUT_MS
    const none = await defineFor()
    check('vite: no env → no define (browser default 10s)', none === undefined, String(none))
    process.env.STACKWRANGLER_TOPOLOGY_TIMEOUT_MS = '4321'
    const fromServer = await defineFor()
    check('vite: browser deadline defaults to server env', fromServer === '"4321"', String(fromServer))
    process.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS = '1234'
    const explicit = await defineFor()
    check('vite: explicit VITE_ deadline wins', explicit === '"1234"', String(explicit))
  } finally {
    if (prevServer === undefined) delete process.env.STACKWRANGLER_TOPOLOGY_TIMEOUT_MS
    else process.env.STACKWRANGLER_TOPOLOGY_TIMEOUT_MS = prevServer
    if (prevBrowser === undefined) delete process.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS
    else process.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS = prevBrowser
  }
}

const DEADLINE_MS = 250
let hang = true
let hungHits = 0
let onHungHit: (() => void) | undefined
let healthyHits = 0
const openSockets = new Set<Socket>()

function emptyReply(
  method: string,
  path: string,
  headers: Record<string, string>,
  reqBody: string,
): { contentType: string; body: string } {
  if (headers['x-amz-target']) {
    return { contentType: 'application/x-amz-json-1.1', body: '{}' }
  }
  if (method === 'GET' && path.startsWith('/2015-03-31/functions')) {
    return { contentType: 'application/json', body: '{"Functions":[]}' }
  }
  if (method === 'GET' && path.startsWith('/2013-04-01/hostedzone')) {
    return {
      contentType: 'application/xml',
      body: '<ListHostedZonesResponse xmlns="https://route53.amazonaws.com/doc/2013-04-01/"><HostedZones/><IsTruncated>false</IsTruncated><MaxItems>100</MaxItems></ListHostedZonesResponse>',
    }
  }
  if (method === 'GET') {
    return {
      contentType: 'application/xml',
      body: '<ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Buckets/></ListAllMyBucketsResult>',
    }
  }
  const action = /Action=([A-Za-z0-9]+)/.exec(reqBody)?.[1] ?? 'Describe'
  return {
    contentType: 'text/xml',
    body: `<${action}Response><${action}Result/></${action}Response>`,
  }
}

const fakeEmu = createNetServer((socket) => {
  openSockets.add(socket)
  socket.on('close', () => openSockets.delete(socket))
  socket.on('error', () => {})
  let buf = Buffer.alloc(0)
  let handled = false
  socket.on('data', (chunk: Buffer) => {
    if (handled) return
    buf = Buffer.concat([buf, chunk])
    const headerEnd = buf.indexOf('\r\n\r\n')
    if (headerEnd < 0) return
    const lines = buf.subarray(0, headerEnd).toString('utf8').split('\r\n')
    const [method = 'GET', path = '/'] = (lines[0] ?? '').split(' ')
    const headers: Record<string, string> = {}
    for (const line of lines.slice(1)) {
      const colon = line.indexOf(':')
      if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
    }
    const contentLen = Number(headers['content-length'] ?? '0') || 0
    if (buf.length < headerEnd + 4 + contentLen) return
    handled = true
    if (hang) {
      hungHits += 1
      onHungHit?.()
      return
    }
    healthyHits += 1
    const reqBody = buf.subarray(headerEnd + 4, headerEnd + 4 + contentLen).toString('utf8')
    const reply = emptyReply(method, path, headers, reqBody)
    const payload = Buffer.from(reply.body, 'utf8')
    socket.write(
      `HTTP/1.1 200 OK\r\nContent-Type: ${reply.contentType}\r\nContent-Length: ${payload.length}\r\nConnection: close\r\n\r\n`,
    )
    socket.end(payload)
  })
})
await new Promise<void>((resolve) => fakeEmu.listen(0, '127.0.0.1', () => resolve()))
const emuAddr = fakeEmu.address()
if (!emuAddr || typeof emuAddr === 'string') throw new Error('fakeEmu has no port')
const emuUrl = `http://127.0.0.1:${emuAddr.port}`

type SnapshotMode =
  | 'plain-502'
  | 'timeout-502'
  | '404'
  | 'throw'
  | 'non-json-502'
  | 'hang'
  | 'gated-404'
let snapshotMode: SnapshotMode = 'plain-502'
let snapshotHits = 0
let snapshotAborts = 0
let snapshotGate: Promise<void> = Promise.resolve()
let releaseSnapshotGate: () => void = () => {}
function armSnapshotGate(): void {
  snapshotGate = new Promise<void>((resolve) => {
    releaseSnapshotGate = resolve
  })
}
const realFetch = globalThis.fetch
async function browserFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url === '/_awsl/topology') {
    snapshotHits += 1
    if (snapshotMode === '404') return new Response('not found', { status: 404 })
    if (snapshotMode === 'throw') throw new TypeError('fetch failed')
    if (snapshotMode === 'non-json-502') {
      return new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } })
    }
    if (snapshotMode === 'gated-404') {
      const signal = init?.signal
      return new Promise<Response>((resolve, reject) => {
        let settled = false
        const onAbort = () => {
          if (settled) return
          settled = true
          snapshotAborts += 1
          reject(signal?.reason)
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        void snapshotGate.then(() => {
          if (settled) return
          settled = true
          signal?.removeEventListener('abort', onAbort)
          resolve(new Response('not found', { status: 404 }))
        })
      })
    }
    if (snapshotMode === 'hang') {
      const signal = init?.signal
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            snapshotAborts += 1
            reject(signal.reason)
          },
          { once: true },
        )
      })
    }
    const body =
      snapshotMode === 'timeout-502'
        ? { error: 'topology load timed out after 10000ms', source: 'server-snapshot', code: TOPOLOGY_TIMEOUT_CODE, timeoutMs: 10_000 }
        : { error: 'topology module missing fetchAccountTopology', source: 'server-snapshot' }
    return new Response(JSON.stringify(body), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    })
  }
  return realFetch(input, init)
}
Object.defineProperty(globalThis, 'fetch', { value: browserFetch, configurable: true, writable: true })
Object.defineProperty(globalThis, 'window', {
  value: { location: { origin: emuUrl } },
  configurable: true,
  writable: true,
})

const vite = await createViteServer({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  root: fileURLToPath(new URL('..', import.meta.url)),
  logLevel: 'silent',
  server: { middlewareMode: true },
  define: {
    'import.meta.env.VITE_IAM_ENDPOINT': JSON.stringify(emuUrl),
    'import.meta.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS': JSON.stringify(String(DEADLINE_MS)),
  },
})

type BrowserTopologyModule = {
  fetchAccountTopology: (opts?: { force?: boolean; signal?: AbortSignal }) => Promise<unknown>
  browserTopologyDeadlineMs: () => number
}

function isBrowserTopologyModule(mod: unknown): mod is BrowserTopologyModule {
  return (
    !!mod &&
    typeof mod === 'object' &&
    'fetchAccountTopology' in mod &&
    typeof mod.fetchAccountTopology === 'function' &&
    'browserTopologyDeadlineMs' in mod &&
    typeof mod.browserTopologyDeadlineMs === 'function'
  )
}

async function settle(p: Promise<unknown>): Promise<{ ok: boolean; value: unknown; ms: number }> {
  const t0 = Date.now()
  let guard: ReturnType<typeof setTimeout> | undefined
  const stuck = new Promise<never>((_, reject) => {
    guard = setTimeout(() => reject(new Error('still spinning after 5000ms (no deadline)')), 5000)
  })
  try {
    const value = await Promise.race([p, stuck])
    return { ok: true, value, ms: Date.now() - t0 }
  } catch (err) {
    return { ok: false, value: err, ms: Date.now() - t0 }
  } finally {
    clearTimeout(guard)
  }
}

function errName(v: unknown): string {
  return v instanceof Error ? `${v.name}: ${v.message}` : String(v)
}

try {
  const mod: unknown = await vite.ssrLoadModule('/src/lib/topology.ts')
  if (!isBrowserTopologyModule(mod)) throw new Error('topology module missing browser exports')
  check('browser: deadline from VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS', mod.browserTopologyDeadlineMs() === DEADLINE_MS, String(mod.browserTopologyDeadlineMs()))

  for (const run of [1, 2]) {
    hungHits = 0
    const r = await settle(mod.fetchAccountTopology({ force: true }))
    check(
      `browser: hung fan-out #${run} rejects within deadline`,
      !r.ok && r.ms >= DEADLINE_MS - 20 && r.ms < 2000 && hungHits > 0,
      `ok=${r.ok} ms=${r.ms} hungHits=${hungHits} err=${errName(r.value)}`,
    )
    check(
      `browser: hung fan-out #${run} is TopologyUnreachableError`,
      r.value instanceof Error && r.value.name === 'TopologyUnreachableError' && r.value.message.startsWith('LocalEmu unreachable'),
      errName(r.value),
    )
  }
  check('browser: tried /_awsl/topology first', snapshotHits >= 2, String(snapshotHits))

  // Server already proved LocalEmu hung: fail fast, no browser SDK calls.
  snapshotMode = 'timeout-502'
  hungHits = 0
  const fast = await settle(mod.fetchAccountTopology({ force: true }))
  check(
    'browser: coded timeout 502 → unreachable well under the deadline',
    !fast.ok && fast.ms < DEADLINE_MS / 2,
    `ok=${fast.ok} ms=${fast.ms} err=${errName(fast.value)}`,
  )
  check(
    'browser: coded timeout 502 carries the server message',
    fast.value instanceof Error &&
      fast.value.name === 'TopologyUnreachableError' &&
      fast.value.message.includes('topology load timed out after 10000ms'),
    errName(fast.value),
  )
  check('browser: coded timeout 502 makes no SDK calls', hungHits === 0 && healthyHits === 0, `hung=${hungHits} healthy=${healthyHits}`)

  hang = false
  snapshotMode = 'plain-502'
  const ok = await settle(mod.fetchAccountTopology({ force: true }))
  check(
    'browser: next call after timeout starts fresh and succeeds',
    ok.ok && isAccountTopology(ok.value) && ok.value.source === 'client-fanout' && ok.ms < 2000 && healthyHits >= 20,
    `ok=${ok.ok} ms=${ok.ms} healthyHits=${healthyHits} err=${ok.ok ? '' : errName(ok.value)}`,
  )

  const fallbacks: Array<[SnapshotMode, string]> = [
    ['404', '404 (preview / no snapshot route)'],
    ['throw', 'network error (fetch throws)'],
    ['non-json-502', 'non-JSON 502 body'],
  ]
  for (const [mode, label] of fallbacks) {
    snapshotMode = mode
    const before = healthyHits
    const r = await settle(mod.fetchAccountTopology({ force: true }))
    check(
      `browser: ${label} still falls back to fan-out`,
      r.ok && isAccountTopology(r.value) && r.value.source === 'client-fanout' && healthyHits > before,
      `ok=${r.ok} err=${r.ok ? '' : errName(r.value)}`,
    )
  }

  // Hung dev server: the snapshot fetch itself sits under the deadline.
  snapshotMode = 'hang'
  hang = true
  hungHits = 0
  snapshotAborts = 0
  const hungDev = await settle(mod.fetchAccountTopology({ force: true }))
  check(
    'browser: hung /_awsl/topology → unreachable within deadline, no SDK calls',
    !hungDev.ok &&
      hungDev.value instanceof Error &&
      hungDev.value.name === 'TopologyUnreachableError' &&
      hungDev.ms >= DEADLINE_MS - 20 &&
      hungDev.ms < 2000 &&
      hungHits === 0 &&
      snapshotAborts === 1,
    `ms=${hungDev.ms} hungHits=${hungHits} aborts=${snapshotAborts} err=${errName(hungDev.value)}`,
  )

  // Query cancel aborts the in-flight snapshot fetch with a cancel reason (not timeout) and frees the slot.
  snapshotAborts = 0
  const cancel = new AbortController()
  const cancelled = settle(mod.fetchAccountTopology({ force: true, signal: cancel.signal }))
  setTimeout(() => cancel.abort(), 30)
  const c = await cancelled
  check(
    'browser: Query cancel aborts the snapshot fetch well under the deadline',
    !c.ok && c.ms < DEADLINE_MS - 50 && snapshotAborts === 1 && !(c.value instanceof Error && c.value.name === 'TopologyUnreachableError'),
    `ok=${c.ok} ms=${c.ms} aborts=${snapshotAborts} err=${errName(c.value)}`,
  )
  check(
    'browser: Query cancel rejects with cancel reason, not timeout',
    c.value instanceof Error && c.value.name === 'AbortError' && c.value.message === TOPOLOGY_CANCEL_MESSAGE,
    errName(c.value),
  )
  snapshotMode = '404'
  hang = false
  const afterCancel = await settle(mod.fetchAccountTopology({ force: true }))
  check(
    'browser: next call after cancel starts fresh',
    afterCancel.ok && isAccountTopology(afterCancel.value),
    afterCancel.ok ? '' : errName(afterCancel.value),
  )

  // Cancel after fallback fan-out started: in-flight SDK calls + queued emuLimit tasks abort, next call fresh.
  snapshotMode = '404'
  hang = true
  hungHits = 0
  const fanOutStarted = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('fan-out did not reach 4 in-flight SDK calls')), 2000)
    onHungHit = () => {
      if (hungHits >= 4) {
        onHungHit = undefined
        clearTimeout(t)
        resolve()
      }
    }
  })
  const fanOutCancel = new AbortController()
  const cancelledFanOut = settle(mod.fetchAccountTopology({ force: true, signal: fanOutCancel.signal }))
  await fanOutStarted
  const socketsAtCancel = openSockets.size
  fanOutCancel.abort()
  const cf = await cancelledFanOut
  const closeStart = Date.now()
  while (openSockets.size > 0 && Date.now() - closeStart < 500) {
    await new Promise((r) => setTimeout(r, 5))
  }
  check(
    'browser: cancel during fan-out rejects with cancel reason before deadline',
    !cf.ok &&
      cf.ms < DEADLINE_MS - 30 &&
      cf.value instanceof Error &&
      cf.value.name === 'AbortError' &&
      cf.value.message === TOPOLOGY_CANCEL_MESSAGE,
    `ok=${cf.ok} ms=${cf.ms} err=${errName(cf.value)}`,
  )
  check(
    'browser: cancel during fan-out aborts in-flight SDK sockets and queued emuLimit tasks',
    socketsAtCancel === 4 && openSockets.size === 0 && hungHits === 4,
    `socketsAtCancel=${socketsAtCancel} openNow=${openSockets.size} hungHits=${hungHits}`,
  )
  hang = false
  healthyHits = 0
  const afterFanOutCancel = await settle(mod.fetchAccountTopology({ force: true }))
  check(
    'browser: next call after fan-out cancel starts fresh',
    afterFanOutCancel.ok &&
      isAccountTopology(afterFanOutCancel.value) &&
      afterFanOutCancel.value.source === 'client-fanout' &&
      healthyHits >= 20,
    `ok=${afterFanOutCancel.ok} healthyHits=${healthyHits} err=${afterFanOutCancel.ok ? '' : errName(afterFanOutCancel.value)}`,
  )

  // Shared-run cancel: signal-less joiner must survive when the other caller cancels (both orders).
  snapshotMode = 'gated-404'
  hang = false
  {
    armSnapshotGate()
    snapshotAborts = 0
    healthyHits = 0
    const cStarter = new AbortController()
    const pStarter = settle(mod.fetchAccountTopology({ force: true, signal: cStarter.signal }))
    const pSignalLessJoiner = settle(mod.fetchAccountTopology({ force: true }))
    cStarter.abort()
    const rStarter = await pStarter
    check(
      'browser: shared-run starter cancel detaches starter without aborting flight',
      !rStarter.ok &&
        rStarter.value instanceof Error &&
        rStarter.value.message === TOPOLOGY_CANCEL_MESSAGE &&
        snapshotAborts === 0,
      `aborts=${snapshotAborts} err=${errName(rStarter.value)}`,
    )
    releaseSnapshotGate()
    const rJoiner = await pSignalLessJoiner
    check(
      'browser: signal-less joiner survives starter cancel and resolves',
      rJoiner.ok && isAccountTopology(rJoiner.value) && rJoiner.value.source === 'client-fanout' && healthyHits >= 20,
      `ok=${rJoiner.ok} healthyHits=${healthyHits} err=${rJoiner.ok ? '' : errName(rJoiner.value)}`,
    )
  }
  {
    armSnapshotGate()
    snapshotAborts = 0
    healthyHits = 0
    const pSignalLessStarter = settle(mod.fetchAccountTopology({ force: true }))
    const cJoiner = new AbortController()
    const pJoiner = settle(mod.fetchAccountTopology({ force: true, signal: cJoiner.signal }))
    cJoiner.abort()
    const rJoiner = await pJoiner
    check(
      'browser: shared-run joiner cancel detaches joiner without aborting signal-less starter',
      !rJoiner.ok &&
        rJoiner.value instanceof Error &&
        rJoiner.value.message === TOPOLOGY_CANCEL_MESSAGE &&
        snapshotAborts === 0,
      `aborts=${snapshotAborts} err=${errName(rJoiner.value)}`,
    )
    releaseSnapshotGate()
    const rStarter = await pSignalLessStarter
    check(
      'browser: signal-less starter survives joiner cancel and resolves',
      rStarter.ok && isAccountTopology(rStarter.value) && rStarter.value.source === 'client-fanout' && healthyHits >= 20,
      `ok=${rStarter.ok} healthyHits=${healthyHits} err=${rStarter.ok ? '' : errName(rStarter.value)}`,
    )
  }
  {
    armSnapshotGate()
    snapshotAborts = 0
    const ca = new AbortController()
    const cb = new AbortController()
    const pa = settle(mod.fetchAccountTopology({ force: true, signal: ca.signal }))
    const pb = settle(mod.fetchAccountTopology({ force: true, signal: cb.signal }))
    ca.abort()
    const ra = await pa
    check(
      'browser: shared-run stays alive while one signal caller remains',
      !ra.ok && snapshotAborts === 0,
      `aborts=${snapshotAborts} err=${errName(ra.value)}`,
    )
    cb.abort()
    const rb = await pb
    check(
      'browser: shared-run abandons once all signal callers cancel',
      !rb.ok &&
        rb.value instanceof Error &&
        rb.value.message === TOPOLOGY_CANCEL_MESSAGE &&
        snapshotAborts === 1,
      `aborts=${snapshotAborts} err=${errName(rb.value)}`,
    )
    releaseSnapshotGate()
  }
} finally {
  await vite.close()
  for (const s of openSockets) s.destroy()
  await new Promise<void>((resolve) => fakeEmu.close(() => resolve()))
  Object.defineProperty(globalThis, 'fetch', { value: realFetch, configurable: true, writable: true })
  Reflect.deleteProperty(globalThis, 'window')
}

if (failed > 0) {
  console.error(`${failed} topology browser-deadline check(s) failed`)
  process.exit(1)
}
console.log('ok architecture-map topology browser fallback deadline')
