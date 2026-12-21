import { QueryClient } from '@tanstack/react-query';

/**
 * Shared TanStack Query client (server state).
 *
 * - staleTime 30 s: navigating between pages reuses data instead of refetching.
 * - Refetch on window focus, so a tab left open picks up colleagues' changes.
 * - No retries for errors the user cannot fix by waiting (permission, not found,
 *   expired session, rule violations); up to 2 retries for network/server errors.
 *
 * Demo mode never issues a query, so this client stays idle there.
 */
const NO_RETRY_CODES = new Set(['42501', 'P0002', 'PGRST116', 'PGRST301', 'PGRST302', 'PGRST303', '23514', '23505', '23503', '22023']);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true,
      retry: (failureCount, error) => {
        const code = (error as { code?: string } | null)?.code;
        if (code && NO_RETRY_CODES.has(code)) return false;
        return failureCount < 2;
      },
    },
    mutations: { retry: false },
  },
});
