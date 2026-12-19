export const DEFAULT_TOPOLOGY_DEADLINE_MS = 10_000

/** Positive integer ms, else the 10s default. */
export function parseTopologyDeadlineMs(raw: string | undefined): number {
  const trimmed = raw?.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) return DEFAULT_TOPOLOGY_DEADLINE_MS
  const ms = Number(trimmed)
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

/** Browser /aws-iam fan-out hit its deadline — LocalEmu is hung or unreachable. */
export class TopologyUnreachableError extends Error {
  readonly timeoutMs: number
  constructor(timeoutMs: number) {
    super(
      `LocalEmu unreachable — topology load timed out after ${timeoutMs}ms. ` +
        'Check ./bin/stackwrangler status, then Refresh to retry.',
    )
    this.name = 'TopologyUnreachableError'
    this.timeoutMs = timeoutMs
  }
}
