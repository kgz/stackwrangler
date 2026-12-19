import { config } from './config'

/**
 * Server-side (SSR topology snapshot) per-attempt SDK bounds, sized under
 * DEFAULT_TOPOLOGY_DEADLINE_MS (10s): with maxAttempts:2, a stalled non-aborted
 * call settles in ~2 × 4s ≈ 8.1s so optional reads degrade to gaps before the
 * 10s deadline. When the overall deadline fires first, AbortSignal aborts
 * in-flight calls and drops queued emuLimit tasks immediately.
 */
export const EMU_SERVER_CONNECT_TIMEOUT_MS = 1500
export const EMU_SERVER_REQUEST_TIMEOUT_MS = 4000

/**
 * Shared credentials + LocalEmu endpoint (via Vite /aws-iam proxy in browser).
 * maxAttempts:2 — fail fast; console API fan-out must stay under the latency
 * budget (≤250ms ideal / ≤500ms hard for interactive surfaces).
 */
export function emuCreds() {
  return {
    region: config.region,
    endpoint: config.iamEndpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    maxAttempts: 2,
    ...(typeof window === 'undefined'
      ? {
          requestHandler: {
            connectionTimeout: EMU_SERVER_CONNECT_TIMEOUT_MS,
            requestTimeout: EMU_SERVER_REQUEST_TIMEOUT_MS,
            throwOnRequestTimeout: true,
          },
        }
      : {}),
  }
}

export function emuSendOpts(
  signal?: AbortSignal,
): { abortSignal: AbortSignal } | undefined {
  return signal ? { abortSignal: signal } : undefined
}

export function emuAbortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
  )
}

/**
 * Browsers cap ~6 connections per host — unbounded Promise.all to /aws-iam stalls.
 * Server-side snapshot (#913) talks to LocalEmu directly → higher concurrency.
 */
const EMU_LIMIT_BROWSER = 4
const EMU_LIMIT_SERVER = 12
const EMU_LIMIT =
  typeof window === 'undefined' ? EMU_LIMIT_SERVER : EMU_LIMIT_BROWSER
let emuActive = 0
const emuWait: Array<() => void> = []

export async function emuLimit<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw emuAbortReason(signal)
  while (emuActive >= EMU_LIMIT) {
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const wake = () => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        const idx = emuWait.indexOf(wake)
        if (idx >= 0) emuWait.splice(idx, 1)
        reject(
          signal
            ? emuAbortReason(signal)
            : new DOMException('The operation was aborted.', 'AbortError'),
        )
      }
      emuWait.push(wake)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    if (signal?.aborted) {
      if (emuActive < EMU_LIMIT) {
        const next = emuWait.shift()
        if (next) next()
      }
      throw emuAbortReason(signal)
    }
  }
  emuActive += 1
  try {
    return await fn()
  } finally {
    emuActive -= 1
    const next = emuWait.shift()
    if (next) next()
  }
}
