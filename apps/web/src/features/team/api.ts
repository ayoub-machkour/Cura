import type {
  ActivityDto,
  CreateInternRequest,
  CreateSecretaryRequest,
  CreateReplacementRequest,
  Page,
  PracticeAccessDto,
  TeamDto,
  UpdatePracticeAccessRequest,
} from '@cura/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';

const TEAM = ['team'] as const;

export function useTeam() {
  const api = useApi();
  return useQuery({ queryKey: TEAM, queryFn: ({ signal }) => api.get<TeamDto>('/team', undefined, signal) });
}

/** Ce qu'un membre de l'équipe a fait au cabinet (journal), plus récent d'abord. */
/** Journal d'un accès temporaire (`/team/:id`) ou d'un compte du secrétariat (`/team/secretaries/:id`). */
export function useActivity(path: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...TEAM, path, 'activity'],
    queryFn: ({ pageParam, signal }) => api.get<Page<ActivityDto>>(`${path}/activity`, { cursor: pageParam, limit: 30 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    gcTime: 0,
  });
}

function useTeamMutation<T>(fn: (body: T) => Promise<PracticeAccessDto>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: TEAM }) });
}

export function useAddReplacement() {
  const api = useApi();
  return useTeamMutation((body: CreateReplacementRequest) => api.post<PracticeAccessDto>('/team/replacements', body));
}

export function useAddIntern() {
  const api = useApi();
  return useTeamMutation((body: CreateInternRequest) => api.post<PracticeAccessDto>('/team/interns', body));
}

export function useUpdatePeriod() {
  const api = useApi();
  return useTeamMutation(({ id, ...period }: UpdatePracticeAccessRequest & { id: string }) =>
    api.patch<PracticeAccessDto>(`/team/${id}`, period),
  );
}

export function useEndAccess() {
  const api = useApi();
  return useTeamMutation((id: string) => api.post<PracticeAccessDto>(`/team/${id}/end`));
}

type Secretary = TeamDto['secretaries'][number];
function useSecretaryMutation<T>(fn: (body: T) => Promise<Secretary>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: TEAM }) });
}

/** Nouvelle secrétaire : mot de passe temporaire, qu'elle remplace à sa première connexion. */
export function useAddSecretary() {
  const api = useApi();
  return useSecretaryMutation((body: CreateSecretaryRequest) => api.post<Secretary>('/team/secretaries', body));
}

/** Mot de passe oublié : nouveau mot de passe temporaire (ses sessions sont coupées). */
export function useResetSecretaryPassword() {
  const api = useApi();
  return useSecretaryMutation(({ userId, password }: { userId: string; password: string }) =>
    api.post<Secretary>(`/team/secretaries/${userId}/password`, { password }),
  );
}

export function useSetSecretaryActive() {
  const api = useApi();
  return useSecretaryMutation(({ userId, active }: { userId: string; active: boolean }) =>
    api.post<Secretary>(`/team/secretaries/${userId}/${active ? 'reactivate' : 'deactivate'}`),
  );
}
