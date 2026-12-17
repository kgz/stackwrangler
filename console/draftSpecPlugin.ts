import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin, ViteDevServer } from 'vite'
import {
  baselineFromTopology,
  buildDraftSpec,
  emptyBaseline,
  isTopologyLike,
  parseDraftIntent,
  type CurrentBaseline,
  type StoredDraft,
  type TopologyLike,
} from './src/lib/draftSpec.ts'

const SPEC_PATH = '/api/draft/spec'
const MAX_BODY_BYTES = 1024 * 1024
const ALLOWED = 'GET, HEAD, PUT, DELETE'

type TopologyLoader = () => Promise<TopologyLike>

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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function viteTopologyLoader(server: ViteDevServer): TopologyLoader {
  return async () => {
    const mod = await server.ssrLoadModule('/src/lib/topology.ts')
    if (
      !mod ||
      typeof mod !== 'object' ||
      !('fetchAccountTopology' in mod) ||
      typeof mod.fetchAccountTopology !== 'function'
    ) {
      throw new Error('topology module missing fetchAccountTopology')
    }
    const topo: unknown = await mod.fetchAccountTopology({ force: true })
    if (!isTopologyLike(topo)) throw new Error('topology snapshot malformed')
    return topo
  }
}

async function loadBaseline(load: TopologyLoader): Promise<CurrentBaseline> {
  try {
    return baselineFromTopology(await load())
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return emptyBaseline('unavailable', message)
  }
}

/**
 * The draft lives in this process (the console dev server): the canvas pushes
 * it with PUT, agents read it with GET. Nothing is written to disk or AWS.
 */
function draftSpecMiddleware(load: TopologyLoader) {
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
        ? await loadBaseline(load)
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
      let parsedBody: unknown
      try {
        parsedBody = JSON.parse(await readBody(req))
      } catch (err) {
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

/** Local draft intent spec for agents: GET/PUT/DELETE /api/draft/spec (#932). */
export function draftSpecPlugin(opts?: { loadTopology?: TopologyLoader }): Plugin {
  return {
    name: 'awsbox-draft-spec',
    configureServer(server) {
      const load = opts?.loadTopology ?? viteTopologyLoader(server)
      server.middlewares.use(draftSpecMiddleware(load))
    },
  }
}
