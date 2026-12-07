import type {
  AuthSessionResponse,
  LoginCodeChallenge,
  LoginRequest,
  LoginResponse,
  Role,
  UserDto,
  VerifyLoginCodeInput,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { ApiError } from '@/lib/api/client';
import { endSession, SESSION_KEY, useApi } from '@/lib/api/provider';
import { UserFacingError } from '@/lib/errors';

export type StaffRole = Exclude<Role, 'patient'>;
export type StaffUser = UserDto & { role: StaffRole };

/** Les patients utilisent l'application mobile : l'application cabinet est réservée au personnel. */
export class PatientAccountError extends UserFacingError {
  constructor() {
    super('Cette application est réservée au cabinet. Les patients utilisent l’application mobile Cura.');
  }
}

/** Nom affiché d'un membre du personnel (« Nadia Alami »), ou null s'il n'en a pas (ancien compte). */
export const staffName = (user: Pick<UserDto, 'firstName' | 'lastName'>): string | null =>
  user.firstName ? [user.firstName, user.lastName].filter(Boolean).join(' ') : null;

export const isStaff = (user: UserDto | null | undefined): user is StaffUser => !!user && user.role !== 'patient';

/** Utilisateur connecté ; `null` si aucune session (pas une erreur). */
export function useSession() {
  const api = useApi();
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: async () => {
      try {
        return await api.get<UserDto>('/auth/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: Infinity,
    retry: false,
  });
}

/**
 * Utilisateur fourni par la garde de session à toute la partie connectée.
 * Passer par un contexte (et non relire le cache) garantit que les pages ne s'affichent
 * jamais sans utilisateur, même pendant la fraction de seconde d'une déconnexion.
 */
export const CurrentUserContext = createContext<StaffUser | null>(null);

export function useCurrentUser(): StaffUser {
  const user = useContext(CurrentUserContext);
  if (!user) throw new Error('useCurrentUser doit être utilisé sous <RequireSession>');
  return user;
}

/** Session ouverte : rien d'une session précédente (autre personne du même poste) ne survit. */
function useOpenSession() {
  const api = useApi();
  const qc = useQueryClient();
  return async (user: UserDto): Promise<StaffUser> => {
    if (!isStaff(user)) {
      await api.post('/auth/logout').catch(() => undefined);
      throw new PatientAccountError();
    }
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
    qc.setQueryData(SESSION_KEY, user);
    return user;
  };
}

/**
 * Connexion, étape 1 (email et mot de passe). Personnel : un code est ensuite demandé (envoyé
 * par email), sauf sur un ordinateur gardé de confiance où la session s'ouvre aussitôt.
 */
export function useLogin() {
  const api = useApi();
  const open = useOpenSession();
  return useMutation({
    mutationFn: async (body: LoginRequest): Promise<{ user: StaffUser } | { challenge: LoginCodeChallenge }> => {
      const res = await api.post<LoginResponse>('/auth/login', body);
      if ('codeRequired' in res) return { challenge: res };
      return { user: await open(res.user) };
    },
  });
}

/** Connexion, étape 2 : le code reçu par email. */
export function useVerifyLoginCode() {
  const api = useApi();
  const open = useOpenSession();
  return useMutation({
    mutationFn: async (body: VerifyLoginCodeInput) => open((await api.post<AuthSessionResponse>('/auth/login/verify', body)).user),
  });
}

export function useResendLoginCode() {
  const api = useApi();
  return useMutation({ mutationFn: (challengeId: string) => api.post<void>('/auth/login/resend', { challengeId }) });
}

export function useLogout() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/auth/logout'),
    // Même si le serveur est injoignable, on ne garde aucune donnée à l'écran.
    onSettled: () => endSession(qc),
  });
}
