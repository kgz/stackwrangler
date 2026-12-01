import { config } from './config'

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

/**
 * Bounded parallel map. Prefer Promise.all(tasks.map((t) => emuLimit(t))) when
 * return types differ — that keeps tuple inference without assertions.
 */
export async function mapPool<T>(
  tasks: Array<() => Promise<T>>,
  limit = EMU_LIMIT,
): Promise<T[]> {
  if (tasks.length === 0) return []
  const out: T[] = new Array(tasks.length)
  let cursor = 0
  async function worker() {
    for (;;) {
      const i = cursor
      cursor += 1
      if (i >= tasks.length) return
      const task = tasks[i]
      if (!task) return
      out[i] = await task()
    }
  }
  const n = Math.min(limit, tasks.length)
  const workers: Array<Promise<void>> = []
  for (let w = 0; w < n; w += 1) workers.push(worker())
  await Promise.all(workers)
  return out
}
