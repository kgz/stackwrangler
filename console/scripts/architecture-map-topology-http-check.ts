/**
 * Live HTTP check for GET /_awsl/topology on a running console dev server (#913).
 * Used by bin/architecture-map-topology-budget-smoke.sh when CONSOLE_URL answers.
 */
import { isAccountTopology } from '../src/lib/topologyGuard.ts'

const base = (process.env.CONSOLE_URL ?? 'http://127.0.0.1:3000').replace(
  /\/+$/,
  '',
)
const url = `${base}/_awsl/topology`
const failures: string[] = []

function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

const get = await fetch(url, { headers: { accept: 'application/json' } })
check('GET 200', get.status === 200, `got ${get.status}`)
const type = get.headers.get('content-type') ?? ''
check('GET json content-type', type.startsWith('application/json'), type)
const text = await get.text()
let body: unknown = null
try {
  body = JSON.parse(text)
} catch {
  check('GET body is JSON', false, text.slice(0, 80))
}
check('GET body passes isAccountTopology', isAccountTopology(body))

const post = await fetch(url, { method: 'POST' })
check('POST 405', post.status === 405, `got ${post.status}`)
check('POST allow header', post.headers.get('allow') === 'GET, HEAD')

const head = await fetch(url, { method: 'HEAD' })
check('HEAD 200', head.status === 200, `got ${head.status}`)
check('HEAD empty body', (await head.text()) === '')

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL ${f}`)
  process.exit(1)
}
console.log(`ok GET/POST/HEAD ${url}`)
