import type { ConsultationDto, CreateConsultationRequest, Page, UpdateConsultationRequest, VisitRecordDto } from '@cura/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

/** Suivi des consultations du dossier, plus récentes d'abord (10 par page). */
export function useVisitRecords(patientId: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.consultations(patientId),
    queryFn: ({ pageParam, signal }) =>
      api.get<Page<VisitRecordDto>>(`/patients/${patientId}/consultations`, { cursor: pageParam, limit: 10 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Données de santé : pas gardées en mémoire après avoir quitté la fiche.
    gcTime: 0,
  });
}

function useRefreshAfter<TVars>(patientId: string, request: (vars: TVars) => Promise<ConsultationDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.consultations(patientId) }),
  });
}

export function useCreateConsultation(patientId: string) {
  const api = useApi();
  return useRefreshAfter(patientId, (body: CreateConsultationRequest) =>
    api.post<ConsultationDto>(`/patients/${patientId}/consultations`, body),
  );
}

export function useUpdateConsultation(patientId: string) {
  const api = useApi();
  return useRefreshAfter(patientId, ({ id, body }: { id: string; body: UpdateConsultationRequest }) =>
    api.put<ConsultationDto>(`/patients/${patientId}/consultations/${id}`, body),
  );
}
