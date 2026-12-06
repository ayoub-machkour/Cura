import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { clearOfflineProgram } from '../offline-program';
import { ApiClient, ApiError } from './client';

const ApiContext = createContext<ApiClient | null>(null);

/** Pas de nouvel essai automatique sur une erreur du client (4xx) : elle se reproduirait à l'identique. */
const retry = (failureCount: number, error: unknown) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry, staleTime: 15_000, refetchOnWindowFocus: true },
      mutations: { retry: false },
    },
  });
}

export const SESSION_KEY = ['session'] as const;

/** Fin de session : plus aucune donnée en cache, et la session vaut « personne » (retour à la connexion). */
export function endSession(qc: QueryClient): void {
  clearOfflineProgram();
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
  qc.setQueryData(SESSION_KEY, null);
}

/**
 * Fournit le client API et le cache des requêtes.
 * Session expirée (rafraîchissement refusé) : le cache est vidé, ce qui ramène à l'écran de connexion
 * et ne laisse aucune donnée patient en mémoire.
 */
export function ApiProvider({
  children,
  queryClient,
  fetchImpl,
}: {
  children: ReactNode;
  queryClient?: QueryClient;
  /** Remplaçable en test uniquement. */
  fetchImpl?: typeof fetch;
}) {
  const [qc] = useState(() => queryClient ?? createQueryClient());
  const [api] = useState(() => new ApiClient(fetchImpl, () => endSession(qc)));
  return (
    <ApiContext.Provider value={api}>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </ApiContext.Provider>
  );
}

export function useApi(): ApiClient {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi doit être utilisé dans <ApiProvider>');
  return api;
}
