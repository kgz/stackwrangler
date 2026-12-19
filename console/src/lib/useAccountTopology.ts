import { useQuery } from '@tanstack/react-query'
import { attachNodeAlerts, defaultAlertCollectors } from './nodeAlerts'
import { fetchAccountTopology, type AccountTopology } from './topology'
import { TopologyUnreachableError } from './topologyDeadline'

export const ACCOUNT_TOPOLOGY_KEY = ['account-topology'] as const

export async function loadAccountTopology(opts?: {
  signal?: AbortSignal
}): Promise<AccountTopology> {
  const topo = await fetchAccountTopology({ force: true, signal: opts?.signal })
  return attachNodeAlerts(
    topo,
    defaultAlertCollectors({
      prowlerSample: import.meta.env.VITE_ARCH_MAP_PROWLER_SAMPLE === '1',
    }),
  )
}

/**
 * Live LocalEmu topology for the architecture map.
 * Prefers GET /_awsl/topology (server snapshot, #913); falls back to /aws-iam fan-out.
 * TanStack Query owns dedupe / cache / interval — not hand-rolled useEffect polls.
 */
export function useAccountTopology(opts: { live: boolean }) {
  return useQuery({
    queryKey: ACCOUNT_TOPOLOGY_KEY,
    queryFn: ({ signal }) => loadAccountTopology({ signal }),
    staleTime: 5_000,
    refetchInterval: opts.live ? 8_000 : false,
    refetchOnMount: true,
    // A timed-out fan-out already waited the full deadline; surface it now.
    retry: (failures, err) =>
      !(err instanceof TopologyUnreachableError) && failures < 1,
  })
}
