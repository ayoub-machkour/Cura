import type { Page, VisitRecordDto } from '@cura/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useApi } from '@/lib/session';

export const visitKeys = {
  all: (patientId: string) => ['me', 'consultations', patientId] as const,
};

/** Consultations d'une personne, plus récentes d'abord (10 par page) : motif, résumé du médecin, documents remis. */
export function useVisitRecords(patientId: string | undefined) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: visitKeys.all(patientId ?? ''),
    enabled: Boolean(patientId),
    queryFn: ({ pageParam }) => api.get<Page<VisitRecordDto>>(`/patients/${patientId}/consultations`, { cursor: pageParam, limit: 10 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Données de santé : pas gardées en mémoire après avoir quitté l'écran.
    gcTime: 0,
  });
}
