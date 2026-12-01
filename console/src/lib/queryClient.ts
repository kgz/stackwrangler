import { QueryClient } from '@tanstack/react-query'

/** Shared QueryClient — server/emulator reads go through TanStack Query, not Redux. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      gcTime: 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})
