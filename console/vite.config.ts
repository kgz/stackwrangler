import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { draftSpecPlugin } from './draftSpecPlugin.ts'
import { labelsPlugin } from './labelsPlugin.ts'
import { parseTopologyDeadlineMs } from './src/lib/topologyDeadline.ts'
import {
  TOPOLOGY_DEADLINE_ENV,
  topologySnapshotPlugin,
} from './topologySnapshotPlugin.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const iamTarget = env.VITE_IAM_PROXY_TARGET || 'http://127.0.0.1:4566'
  const serverTopologyDeadline = env[TOPOLOGY_DEADLINE_ENV]
  const browserTopologyDeadline =
    env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS ||
    (serverTopologyDeadline
      ? String(parseTopologyDeadlineMs(serverTopologyDeadline))
      : '')

  return {
    define: browserTopologyDeadline
      ? {
          'import.meta.env.VITE_STACKWRANGLER_TOPOLOGY_TIMEOUT_MS':
            JSON.stringify(browserTopologyDeadline),
        }
      : {},
    plugins: [react(), labelsPlugin(), topologySnapshotPlugin(), draftSpecPlugin()],
    server: {
      host: '127.0.0.1',
      port: 3000,
      fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
      proxy: {
        // Browser → same-origin; LocalEmu CORS blocks :3000 even with DISABLE_CORS_CHECKS
        '/aws-iam': {
          target: iamTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/aws-iam/, ''),
        },
        // CloudTrail-lite call log (#194) lives on LocalEmu
        '/_awsl/calls': {
          target: iamTarget,
          changeOrigin: true,
        },
      },
    },
  }
})
