'use client';

import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { isApiError, isTimeoutError } from '@/lib/api/errors';
import { meQueryKey } from '@/lib/session';

/**
 * A request that still gets 401 after the client tried to refresh the session means the session is
 * over (it expired, or it was ended on another phone). Say so once, in one place: the person is
 * now signed out here, and each page shows its sign-in step instead of a broken screen.
 */
export function sessionEnded(err: unknown): boolean {
  return isApiError(err, 'UNAUTHENTICATED') || isApiError(err, 'REFRESH_INVALID');
}

export function makeQueryClient() {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (err, query) => {
        if (sessionEnded(err) && query.queryKey[0] !== meQueryKey[0]) {
          client.setQueryData(meQueryKey, null);
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        // Do not hammer the API on client errors such as 401 or 404, and do not wait out a second
        // and third full timeout on a connection that already did not answer.
        retry: (count, err) =>
          count < 2 && !(isApiError(err) && err.status < 500) && !isTimeoutError(err),
      },
      mutations: { retry: false },
    },
  });
  return client;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(makeQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
