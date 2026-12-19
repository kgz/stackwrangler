/**
 * Pure unit for bin/architecture-map-topology-guard-smoke.sh — #913.
 * isAccountTopology shape guard + GET /_awsl/topology middleware method handling
 * against a fake Vite server. No LocalEmu, no browser.
 */
import { createServer as createNetServer, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'
import { isAccountTopology } from '../src/lib/topologyGuard.ts'
import { singleFlight } from '../src/lib/singleFlight.ts'
import {
  DEFAULT_TOPOLOGY_DEADLINE_MS,
  loadTopologySnapshot,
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
check(
  'assembly failure has no timeout code',
  !!badBody && typeof badBody === 'object' && !('code' in badBody),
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
{
  const parsed: unknown = JSON.parse(hung.res.body || 'null')
  check(
    'deadline: 502 carries code topology_timeout + timeoutMs',
    !!parsed &&
      typeof parsed === 'object' &&
      'code' in parsed &&
      parsed.code === 'topology_timeout' &&
      'timeoutMs' in parsed &&
      parsed.timeoutMs === 150,
    hung.res.body,
  )
}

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
  let seenSignal: AbortSignal | undefined
  const f = singleFlight<number>(() => {})
  void f.run((sig) => {
    seenSignal = sig
    return new Promise<number>(() => {})
  })
  check('flight: abandon aborts the run signal', f.abandon() && seenSignal?.aborted === true)
  check(
    'flight: default abandon reason names timeout',
    seenSignal?.reason instanceof Error && seenSignal.reason.message === 'Topology load timed out',
    String(seenSignal?.reason),
  )
  let cancelSignal: AbortSignal | undefined
  const fc = singleFlight<number>(() => {})
  const pc = fc.run((sig) => {
    cancelSignal = sig
    return new Promise<number>(() => {})
  })
  const customReason = new DOMException('Topology load cancelled', 'AbortError')
  check(
    'flight: abandon forwards explicit cancel reason',
    fc.abandon(pc, customReason) && cancelSignal?.reason === customReason,
    String(cancelSignal?.reason),
  )
}

{
  const f = singleFlight<number>(() => {})
  let settleFirst: (v: number) => void = () => {}
  const p1 = f.run(() => new Promise<number>((r) => { settleFirst = r }))
  check('flight: targeted abandon matches current', f.abandon(p1))
  settleFirst(1)
  await p1
  const p2 = f.run(() => new Promise<number>(() => {}))
  check('flight: stale target cannot abandon newer run', !f.abandon(p1))
  check('flight: newer run stays current', f.run(() => Promise.resolve(0)) === p2)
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
    abandonTopologyInflight: (target?: Promise<unknown>) => flight.abandon(target),
  }), 60)
  for (let i = 0; i < 5; i += 1) await timedCall(stuck)
  check('bound: repeated un-abortable timeouts keep ≤2 fan-outs alive', calls === 2, String(calls))
}

// --- end-to-end Vite SSR + real topology.ts/emuLimit/s3.ts vs node:net (#977) ---
{
  type HangMode = 'all' | 's3' | 'none'
  let hangMode: HangMode = 'all'
  let hungHits = 0
  let healthyHits = 0
  const openSockets = new Set<Socket>()

  function buildAwsEmptyReply(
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
      const headText = buf.subarray(0, headerEnd).toString('utf8')
      const lines = headText.split('\r\n')
      const [method = 'GET', path = '/'] = (lines[0] ?? '').split(' ')
      const headers: Record<string, string> = {}
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(':')
        if (colon > 0) {
          headers[line.slice(0, colon).trim().toLowerCase()] = line
            .slice(colon + 1)
            .trim()
        }
      }
      const contentLen = Number(headers['content-length'] ?? '0') || 0
      if (buf.length < headerEnd + 4 + contentLen) return
      handled = true
      const reqBody = buf
        .subarray(headerEnd + 4, headerEnd + 4 + contentLen)
        .toString('utf8')
      const isS3 =
        method === 'GET' &&
        !path.startsWith('/2015-03-31/') &&
        !path.startsWith('/2013-04-01/')
      if (hangMode === 'all' || (hangMode === 's3' && isS3)) {
        hungHits += 1
        return
      }
      healthyHits += 1
      const reply = buildAwsEmptyReply(method, path, headers, reqBody)
      const payload = Buffer.from(reply.body, 'utf8')
      socket.write(
        `HTTP/1.1 200 OK\r\nContent-Type: ${reply.contentType}\r\nContent-Length: ${payload.length}\r\nConnection: close\r\n\r\n`,
      )
      socket.end(payload)
    })
  })

  await new Promise<void>((resolve) => {
    fakeEmu.listen(0, '127.0.0.1', () => resolve())
  })
  const emuAddr = fakeEmu.address()
  if (!emuAddr || typeof emuAddr === 'string') throw new Error('fakeEmu has no port')
  const emuUrl = `http://127.0.0.1:${emuAddr.port}`

  const prevIam = process.env.VITE_IAM_PROXY_TARGET
  const prevDeadline = process.env[TOPOLOGY_DEADLINE_ENV]
  process.env.VITE_IAM_PROXY_TARGET = emuUrl
  // Short deadline (<< EMU_SERVER_REQUEST_TIMEOUT_MS): proves AbortSignal +
  // emuLimit cancellation free all 12 slots immediately instead of waiting ~8s.
  process.env[TOPOLOGY_DEADLINE_ENV] = '250'

  const vite = await createViteServer({
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    root: fileURLToPath(new URL('..', import.meta.url)),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    define: {
      'import.meta.env.VITE_IAM_PROXY_TARGET': JSON.stringify(emuUrl),
    },
  })

  try {
    await vite.listen()
    // Pre-warm Vite's SSR module transform (~700ms cold) so the 250ms deadline
    // tests actual SDK fan-out / socket hang + recovery, not cold transform.
    await vite.ssrLoadModule('/src/lib/topology.ts')
    const viteAddr = vite.httpServer?.address()
    if (!viteAddr || typeof viteAddr === 'string') throw new Error('vite has no port')
    const snapUrl = `http://127.0.0.1:${viteAddr.port}/_awsl/topology`

    async function fetchSnap(): Promise<{ status: number; body: unknown; ms: number }> {
      const t0 = Date.now()
      const r = await fetch(snapUrl, { signal: AbortSignal.timeout(4000) })
      return { status: r.status, body: await r.json(), ms: Date.now() - t0 }
    }

    // Run 1: TCP accepts and hangs → 502 within the 250ms deadline.
    const r1 = await fetchSnap()
    check(
      'net ssr: hung LocalEmu → 502 within short deadline',
      r1.status === 502 && r1.ms >= 230 && r1.ms < 2000 && hungHits > 0,
      `status=${r1.status} ms=${r1.ms} hungHits=${hungHits}`,
    )

    // Run 2 (immediate, no restart): LocalEmu answers → 200 within 250ms budget.
    hangMode = 'none'
    const r2 = await fetchSnap()
    check(
      'net ssr: immediate next request → 200 without restart',
      r2.status === 200 &&
        r2.ms < 2000 &&
        isAccountTopology(r2.body) &&
        r2.body.source === 'server-snapshot' &&
        healthyHits >= 20,
      `status=${r2.status} ms=${r2.ms} healthyHits=${healthyHits} body=${JSON.stringify(r2.body).slice(0, 120)}`,
    )

    // Runs 3–4: S3 ListBuckets hangs twice in a row (regression check for s3.ts + singleFlight).
    hangMode = 's3'
    hungHits = 0
    const s3Hang1 = await fetchSnap()
    const s3Hang2 = await fetchSnap()
    check(
      'net ssr: two consecutive S3 ListBuckets hangs → both 502',
      s3Hang1.status === 502 && s3Hang2.status === 502 && hungHits >= 2,
      `s1=${s3Hang1.status} s2=${s3Hang2.status} hungHits=${hungHits}`,
    )

    // Run 5: S3 recovers → loadTopologySnapshot and HTTP route both succeed.
    hangMode = 'none'
    const direct = await loadTopologySnapshot(vite, 500)
    check('net ssr: loadTopologySnapshot recovers after S3 hangs', isAccountTopology(direct))
    const r5 = await fetchSnap()
    check('net ssr: GET /_awsl/topology 200 after two S3 hangs', r5.status === 200, String(r5.status))

    // Active draft /api/draft/spec against the same server: hang → unavailable, recover → ok.
    const draftUrl = `http://127.0.0.1:${viteAddr.port}/api/draft/spec`
    const putDraft = await fetch(draftUrl, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'net-recover',
        draft_delta: {
          added_resources: [{ ref: 'q1', kind: 'sqs', name: 'q1' }],
          added_connections: [],
          placement: [],
        },
      }),
    })
    check('net ssr: draft PUT 200', putDraft.status === 200, String(putDraft.status))
    hangMode = 'all'
    const d1Res = await fetch(draftUrl, { signal: AbortSignal.timeout(4000) })
    const d1: unknown = await d1Res.json()
    const d1Base = d1 && typeof d1 === 'object' && 'current_baseline' in d1 ? d1.current_baseline : null
    check(
      'net ssr: hung draft baseline → unavailable within deadline',
      d1Res.status === 200 &&
        !!d1Base &&
        typeof d1Base === 'object' &&
        'status' in d1Base &&
        d1Base.status === 'unavailable',
      JSON.stringify(d1Base),
    )
    hangMode = 'none'
    const d2Res = await fetch(draftUrl, { signal: AbortSignal.timeout(4000) })
    const d2: unknown = await d2Res.json()
    const d2Base = d2 && typeof d2 === 'object' && 'current_baseline' in d2 ? d2.current_baseline : null
    check(
      'net ssr: next draft GET recovers → ok without restart',
      d2Res.status === 200 &&
        !!d2Base &&
        typeof d2Base === 'object' &&
        'status' in d2Base &&
        d2Base.status === 'ok',
      JSON.stringify(d2Base),
    )
  } finally {
    if (prevIam === undefined) delete process.env.VITE_IAM_PROXY_TARGET
    else process.env.VITE_IAM_PROXY_TARGET = prevIam
    if (prevDeadline === undefined) delete process.env[TOPOLOGY_DEADLINE_ENV]
    else process.env[TOPOLOGY_DEADLINE_ENV] = prevDeadline
    await vite.close()
    for (const s of openSockets) s.destroy()
    await new Promise<void>((resolve) => fakeEmu.close(() => resolve()))
  }
}
if (failed > 0) {
  console.error(`${failed} topology guard check(s) failed`)
  process.exit(1)
}
console.log('ok architecture-map topology guard + snapshot method handling')
