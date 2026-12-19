import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import {
  baselineFromTopology,
  buildDraftSpec,
  emptyBaseline,
  parseDraftIntent,
  type CurrentBaseline,
  type StoredDraft,
} from './src/lib/draftSpec.ts'
import type { AccountTopology } from './src/lib/topology.ts'
import {
  loadTopologySnapshot,
  topologyDeadlineMs,
  withTopologyDeadline,
} from './topologySnapshotPlugin.ts'

const SPEC_PATH = '/api/draft/spec'
const MAX_BODY_BYTES = 1024 * 1024
const ALLOWED = 'GET, HEAD, PUT, DELETE'

type TopologyLoader = () => Promise<AccountTopology>
type BoundedTopologyLoader = (timeoutMs: number) => Promise<AccountTopology>

type Next = (err?: unknown) => void

function pathOnly(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? ''
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

class BodyTooLargeError extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        // Keep draining so the 413 reaches the client instead of a reset.
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) reject(new BodyTooLargeError('body too large'))
      else resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

function isJsonContentType(req: IncomingMessage): boolean {
  const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim()
  return type?.toLowerCase() === 'application/json'
}

async function loadBaseline(
  load: BoundedTopologyLoader,
  timeoutMs: number | undefined,
): Promise<CurrentBaseline> {
  try {
    return baselineFromTopology(await load(timeoutMs ?? topologyDeadlineMs()))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return emptyBaseline('unavailable', message)
  }
}

/**
 * The draft lives in this process (the console dev server): the canvas pushes
 * it with PUT, agents read it with GET. Nothing is written to disk or AWS.
 */
function draftSpecMiddleware(load: BoundedTopologyLoader, timeoutMs: number | undefined) {
  let stored: StoredDraft | null = null

  return async function draftSpecHandler(
    req: IncomingMessage,
    res: ServerResponse,
    next: Next,
  ): Promise<void> {
    if (pathOnly(req.url) !== SPEC_PATH) {
      next()
      return
    }
    const method = req.method ?? 'GET'

    if (method === 'GET' || method === 'HEAD') {
      // Draft off: answer empty without touching LocalEmu.
      const baseline = stored
        ? await loadBaseline(load, timeoutMs)
        : emptyBaseline()
      const spec = buildDraftSpec(stored, baseline, new Date())
      if (method === 'HEAD') {
        res.statusCode = 200
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end()
        return
      }
      sendJson(res, 200, spec)
      return
    }

    if (method === 'DELETE') {
      stored = null
      res.statusCode = 204
      res.setHeader('cache-control', 'no-store')
      res.end()
      return
    }

    if (method === 'PUT') {
      if (!isJsonContentType(req)) {
        sendJson(res, 415, { error: 'content-type must be application/json' })
        return
      }
      let parsedBody: unknown
      try {
        parsedBody = JSON.parse(await readBody(req))
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          res.setHeader('connection', 'close')
          sendJson(res, 413, {
            error: `body exceeds ${MAX_BODY_BYTES} bytes`,
          })
          return
        }
        const message = err instanceof Error ? err.message : String(err)
        sendJson(res, 400, { error: `invalid JSON: ${message}` })
        return
      }
      const parsed = parseDraftIntent(parsedBody)
      if (!parsed.ok) {
        sendJson(res, 422, { error: 'invalid draft', details: parsed.errors })
        return
      }
      stored = { intent: parsed.value, updatedAt: new Date().toISOString() }
      sendJson(res, 200, {
        draft: {
          active: true,
          name: stored.intent.name ?? null,
          updated_at: stored.updatedAt,
        },
      })
      return
    }

    res.statusCode = 405
    res.setHeader('allow', ALLOWED)
    res.end()
  }
}

/**
 * Vite's HTML fallback rewrites any extensionless GET/HEAD that takes
 * any media type (curl, fetch, no Accept header) to /index.html, and our route has to sit after
 * Vite's host/CORS checks. Marking the request as JSON-only before those
 * run makes the fallback skip it; the host check still sees the request.
 */
function preferJsonForSpec(
  req: IncomingMessage,
  _res: ServerResponse,
  next: Next,
): void {
  const method = req.method ?? 'GET'
  if (pathOnly(req.url) === SPEC_PATH && (method === 'GET' || method === 'HEAD')) {
    req.headers.accept = 'application/json'
  }
  next()
}

/**
 * Local draft intent spec for agents: GET/PUT/DELETE /api/draft/spec (#932).
 * The route is added from the returned function so it runs after Vite's own
 * host / CORS checks; registering it directly would let a rebound DNS
 * name write the draft and read the baseline.
 */
export function draftSpecPlugin(opts?: {
  loadTopology?: TopologyLoader
  timeoutMs?: number
}): Plugin {
  return {
    name: 'awsbox-draft-spec',
    configureServer(server) {
      const injected = opts?.loadTopology
      const load: BoundedTopologyLoader = injected
        ? (ms) => withTopologyDeadline(injected(), ms)
        : (ms) => loadTopologySnapshot(server, ms)
      server.middlewares.use(preferJsonForSpec)
      return () => {
        server.middlewares.use(draftSpecMiddleware(load, opts?.timeoutMs))
      }
    },
  }
}
