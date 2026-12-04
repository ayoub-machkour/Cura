/**
 * Session de l'application patient : restaurée au démarrage depuis le coffre sécurisé,
 * terminée automatiquement si l'API la refuse (jeton révoqué, compte désactivé).
 */
import type { UserDto } from '@cura/shared';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { ApiClient, ApiError } from './api';
import { unregisterPushDevice } from './push';
import { UserFacingError } from './errors';
import { secureTokenStore } from './token-store';

/**
 * Retour au premier plan = « focus » pour React Query : les données périmées (rendez-vous,
 * notifications) sont rechargées dès que le patient rouvre l'application, même si un événement
 * temps réel a été manqué pendant qu'elle était en arrière-plan.
 */
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
}

/** Fabrique du client API : le coffre sécurisé en production, remplaçable en test. */
let clientFactory = () => new ApiClient(secureTokenStore);
export function setApiClientFactory(factory: () => ApiClient): void {
  clientFactory = factory;
}

export type SessionState = { status: 'loading' } | { status: 'signedOut' } | { status: 'signedIn'; user: UserDto };

/** L'application mobile est réservée aux patients ; le personnel utilise l'application cabinet. */
export class StaffAccountError extends UserFacingError {
  constructor() {
    super('Cette application est réservée aux patients. Le personnel du cabinet utilise l’application cabinet.', 'staffAccount');
  }
}

interface SessionContextValue {
  state: SessionState;
  api: ApiClient;
  /** Ouvre une session (connexion, inscription, activation) et vérifie qu'il s'agit d'un patient. */
  signIn: (open: (api: ApiClient) => Promise<UserDto>) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const retry = (failureCount: number, error: unknown) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2;

export function AppProviders({ children }: { children: ReactNode }) {
  const [api] = useState(clientFactory);
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry, staleTime: 15_000 }, mutations: { retry: false } } }),
  );
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  useEffect(() => {
    const unsubscribe = api.onSessionChange((user) => {
      if (!user) queryClient.clear(); // aucune donnée de santé ne reste en mémoire après la session
      // Seuls les patients entrent dans l'application (un compte du personnel est refusé à la connexion).
      setState(user && user.role === 'patient' ? { status: 'signedIn', user } : { status: 'signedOut' });
    });
    void api
      .restore()
      .then((user) => setState(user && user.role === 'patient' ? { status: 'signedIn', user } : { status: 'signedOut' }))
      .catch(() => setState({ status: 'signedOut' }));
    return unsubscribe;
  }, [api, queryClient]);

  const value = useMemo<SessionContextValue>(
    () => ({
      state,
      api,
      signIn: async (open) => {
        const user = await open(api);
        if (user.role !== 'patient') {
          await api.logout();
          throw new StaffAccountError();
        }
      },
      signOut: async () => {
        // Avant de fermer la session (appel authentifié) : plus de rappels sur cet appareil.
        await unregisterPushDevice(api);
        await api.logout();
      },
    }),
    [state, api],
  );

  return (
    <SessionContext.Provider value={value}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession doit être utilisé dans <AppProviders>');
  return ctx;
}

export const useApi = () => useSession().api;

export function useUser(): UserDto {
  const { state } = useSession();
  if (state.status !== 'signedIn') throw new Error('useUser exige une session ouverte');
  return state.user;
}
