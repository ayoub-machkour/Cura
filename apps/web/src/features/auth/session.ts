import type { AuthSessionResponse, LoginRequest, Role, UserDto } from '@cura/shared';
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

export function useLogin() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: LoginRequest) => {
      const { user } = await api.post<AuthSessionResponse>('/auth/login', body);
      if (!isStaff(user)) {
        await api.post('/auth/logout').catch(() => undefined);
        throw new PatientAccountError();
      }
      return user;
    },
    onSuccess: (user) => {
      // Aucune donnée d'une session précédente (autre utilisateur du même poste) ne survit.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
      qc.setQueryData(SESSION_KEY, user);
    },
  });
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
