import { config } from './config'

/**
 * Server-side (SSR topology snapshot) per-request bound: a hung LocalEmu call
 * must fail and free its emuLimit slot, or every later fan-out queues behind it.
 * Worst case per call ≈ maxAttempts × (connect + request) ≈ 14s.
 */
export const EMU_SERVER_CONNECT_TIMEOUT_MS = 2000
export const EMU_SERVER_REQUEST_TIMEOUT_MS = 5000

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

export async function emuLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (emuActive >= EMU_LIMIT) {
    await new Promise<void>((resolve) => {
      emuWait.push(resolve)
    })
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
