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

export const TOPOLOGY_DEADLINE_ENV = 'STACKWRANGLER_TOPOLOGY_TIMEOUT_MS'
export const DEFAULT_TOPOLOGY_DEADLINE_MS = 10_000

/** Overall deadline for one server-side topology load; bad / unset env → default. */
export function topologyDeadlineMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env[TOPOLOGY_DEADLINE_ENV]?.trim()
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_TOPOLOGY_DEADLINE_MS
  const ms = Number(raw)
  return ms > 0 ? ms : DEFAULT_TOPOLOGY_DEADLINE_MS
}

/** Rejects once `ms` passes (late result dropped), running `onTimeout` first. */
export function withTopologyDeadline<T>(
  work: Promise<T>,
  ms: number,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.()
      reject(new Error(`topology load timed out after ${ms}ms`))
    }, ms)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

/**
 * One force-refreshed fan-out against LocalEmu, shape-checked and bounded by
 * the topology deadline. On timeout the hung run is dropped from
 * fetchAccountTopology's single-flight slot so the next request starts fresh.
 */
export function loadTopologySnapshot(
  server: ViteDevServer,
  timeoutMs: number = topologyDeadlineMs(),
): Promise<AccountTopology> {
  let abandon: (() => void) | undefined
  const work = (async (): Promise<AccountTopology> => {
    const mod = await server.ssrLoadModule('/src/lib/topology.ts')
    if (
      !mod ||
      typeof mod !== 'object' ||
      !('fetchAccountTopology' in mod) ||
      typeof mod.fetchAccountTopology !== 'function'
    ) {
      throw new Error('topology module missing fetchAccountTopology')
    }
    const raw: unknown = mod.fetchAccountTopology({ force: true })
    if (
      'abandonTopologyInflight' in mod &&
      typeof mod.abandonTopologyInflight === 'function'
    ) {
      const drop = mod.abandonTopologyInflight
      abandon = () => {
        drop(raw instanceof Promise ? raw : undefined)
      }
    }
    const topo: unknown = await raw
    if (!isAccountTopology(topo)) {
      throw new Error('topology snapshot returned empty or malformed')
    }
    return topo
  })()
  return withTopologyDeadline(work, timeoutMs, () => abandon?.())
}

async function buildTopologySnapshot(
  server: ViteDevServer,
  timeoutMs: number | undefined,
): Promise<unknown> {
  const topo = await loadTopologySnapshot(server, timeoutMs)
  return { ...topo, source: 'server-snapshot' }
}

function topologyMiddleware(server: ViteDevServer, timeoutMs: number | undefined) {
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
      const body = await buildTopologySnapshot(server, timeoutMs)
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
export function topologySnapshotPlugin(opts?: { timeoutMs?: number }): Plugin {
  return {
    name: 'awsbox-topology-snapshot',
    configureServer(server) {
      server.middlewares.use(topologyMiddleware(server, opts?.timeoutMs))
    },
    configurePreviewServer(server) {
      // Preview has no SSR graph for /src — skip; CLI dump covers offline use.
      void server
    },
  }
}
