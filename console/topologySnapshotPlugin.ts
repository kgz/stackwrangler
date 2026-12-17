import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin, ViteDevServer } from 'vite'
import { isAccountTopology } from './src/lib/topologyGuard.ts'
import type { AccountTopology } from './src/lib/topology.ts'

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function pathOnly(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? ''
}

/** One force-refreshed fan-out against LocalEmu, shape-checked. */
export async function loadTopologySnapshot(
  server: ViteDevServer,
): Promise<AccountTopology> {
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
  if (!isAccountTopology(topo)) {
    throw new Error('topology snapshot returned empty or malformed')
  }
  return topo
}

async function buildTopologySnapshot(server: ViteDevServer): Promise<unknown> {
  const topo = await loadTopologySnapshot(server)
  return { ...topo, source: 'server-snapshot' }
}

function topologyMiddleware(server: ViteDevServer) {
  return async function topologySnapshotMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ): Promise<void> {
    if (pathOnly(req.url) !== '/_awsl/topology') {
      next()
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, HEAD')
      res.end()
      return
    }
    try {
      const body = await buildTopologySnapshot(server)
      if (req.method === 'HEAD') {
        res.statusCode = 200
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end()
        return
      }
      sendJson(res, 200, body)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      sendJson(res, 502, { error: message, source: 'server-snapshot' })
    }
  }
}

/** Assembles architecture-map IR once on the console host (#913). */
export function topologySnapshotPlugin(): Plugin {
  return {
    name: 'awsbox-topology-snapshot',
    configureServer(server) {
      server.middlewares.use(topologyMiddleware(server))
    },
    configurePreviewServer(server) {
      // Preview has no SSR graph for /src — skip; CLI dump covers offline use.
      void server
    },
  }
}
