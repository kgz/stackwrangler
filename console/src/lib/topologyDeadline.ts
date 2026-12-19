export const DEFAULT_TOPOLOGY_DEADLINE_MS = 10_000

/** Positive integer ms, else the 10s default. */
export function parseTopologyDeadlineMs(raw: string | undefined): number {
  const trimmed = raw?.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) return DEFAULT_TOPOLOGY_DEADLINE_MS
  const ms = Number(trimmed)
  return ms > 0 ? ms : DEFAULT_TOPOLOGY_DEADLINE_MS
}

/** Stable `code` on the /_awsl/topology 502 body when the server load hit its deadline. */
export const TOPOLOGY_TIMEOUT_CODE = 'topology_timeout'
export const TOPOLOGY_CANCEL_MESSAGE = 'Topology load cancelled'

export function topologyCancelError(): DOMException {
  return new DOMException(TOPOLOGY_CANCEL_MESSAGE, 'AbortError')
}

export class TopologyTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number) {
    super(`topology load timed out after ${timeoutMs}ms`)
    this.name = 'TopologyTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/** Rejects with TopologyTimeoutError once `ms` passes (late result dropped), running `onTimeout` first. */
export function withTopologyDeadline<T>(
  work: Promise<T>,
  ms: number,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.()
      reject(new TopologyTimeoutError(ms))
    }, ms)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

/** Server snapshot or browser /aws-iam fan-out hit its deadline — LocalEmu is hung or unreachable. */
export class TopologyUnreachableError extends Error {
  readonly timeoutMs: number
  constructor(
    timeoutMs: number,
    detail = `topology load timed out after ${timeoutMs}ms`,
  ) {
    super(
      `LocalEmu unreachable — ${detail}. ` +
        'Check ./bin/stackwrangler status, then Refresh to retry.',
    )
    this.name = 'TopologyUnreachableError'
    this.timeoutMs = timeoutMs
  }
}

/** Unreachable error when a /_awsl/topology error body carries the timeout code; else null. */
export function unreachableFromSnapshotBody(
  body: unknown,
): TopologyUnreachableError | null {
  if (
    !body ||
    typeof body !== 'object' ||
    !('code' in body) ||
    body.code !== TOPOLOGY_TIMEOUT_CODE
  ) {
    return null
  }
  const ms =
    'timeoutMs' in body && typeof body.timeoutMs === 'number'
      ? body.timeoutMs
      : DEFAULT_TOPOLOGY_DEADLINE_MS
  const detail =
    'error' in body && typeof body.error === 'string' && body.error
      ? body.error
      : undefined
  return new TopologyUnreachableError(ms, detail)
}
