import type { LinkRequestDto, MergeResultDto, Page } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';

const LINK_REQUESTS = ['link-requests'] as const;

/** Demandes de rapprochement en attente (inscriptions dans l'app correspondant à un dossier du cabinet). */
export function useLinkRequests() {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: LINK_REQUESTS,
    queryFn: ({ pageParam, signal }) => api.get<Page<LinkRequestDto>>('/patient-link-requests', { cursor: pageParam, limit: 20 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

/** Fusion (tout ou rien côté API) : le dossier de l'app rejoint le dossier historique, conservé. */
export function useApproveLinkRequest() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<MergeResultDto>(`/patient-link-requests/${id}/approve`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: LINK_REQUESTS });
      void qc.invalidateQueries({ queryKey: ['patients'] });
    },
  });
}

export function useRejectLinkRequest() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<void>(`/patient-link-requests/${id}/reject`),
    onSettled: () => qc.invalidateQueries({ queryKey: LINK_REQUESTS }),
  });
}

/** Le secrétariat signale lui-même un doublon : ce dossier (source) sera fusionné dans `targetPatientId`. */
export function useCreateLinkRequest(sourcePatientId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (targetPatientId: string) => api.post<{ id: string }>(`/patients/${sourcePatientId}/link-requests`, { targetPatientId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: LINK_REQUESTS }),
  });
}
