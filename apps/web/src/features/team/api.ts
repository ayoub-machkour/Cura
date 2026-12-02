import type { CreateInternRequest, CreateReplacementRequest, PracticeAccessDto, TeamDto, UpdatePracticeAccessRequest } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';

const TEAM = ['team'] as const;

export function useTeam() {
  const api = useApi();
  return useQuery({ queryKey: TEAM, queryFn: ({ signal }) => api.get<TeamDto>('/team', undefined, signal) });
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
