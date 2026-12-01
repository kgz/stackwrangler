import { useQuery } from '@tanstack/react-query'
import { applyReachabilityAlerts } from './architectureMapTracePath'
import { attachNodeAlerts } from './nodeAlerts'
import { fetchAccountTopology, type AccountTopology } from './topology'

export const ACCOUNT_TOPOLOGY_KEY = ['account-topology'] as const

export async function loadAccountTopology(): Promise<AccountTopology> {
  const withAlerts = attachNodeAlerts(
    await fetchAccountTopology({ force: true }),
  )
  return {
    ...withAlerts,
    nodes: applyReachabilityAlerts(withAlerts.nodes, withAlerts.edges),
  }
}

/**
 * Live LocalEmu topology for the architecture map.
 * Prefers GET /_awsl/topology (server snapshot, #913); falls back to /aws-iam fan-out.
 * TanStack Query owns dedupe / cache / interval — not hand-rolled useEffect polls.
 */
export function useAccountTopology(opts: { live: boolean }) {
  return useQuery({
    queryKey: ACCOUNT_TOPOLOGY_KEY,
    queryFn: loadAccountTopology,
    staleTime: 5_000,
    refetchInterval: opts.live ? 8_000 : false,
    refetchOnMount: true,
  })
}
