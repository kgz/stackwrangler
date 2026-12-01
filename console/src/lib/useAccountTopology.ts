import { useQuery } from '@tanstack/react-query'
import { attachNodeAlerts } from './nodeAlerts'
import { fetchAccountTopology, type AccountTopology } from './topology'

export const ACCOUNT_TOPOLOGY_KEY = ['account-topology'] as const

export async function loadAccountTopology(): Promise<AccountTopology> {
  return attachNodeAlerts(await fetchAccountTopology({ force: true }))
}

/**
 * Live LocalEmu topology for the architecture map.
 * TanStack Query owns dedupe / cache / interval — not hand-rolled useEffect polls.
 * (Redux not used: this is server/emulator state, not client UI state.)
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
