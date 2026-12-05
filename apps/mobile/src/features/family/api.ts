import type { AddDependentRequest, FamilyMemberDto, LinkDependentRequest } from '@cura/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { bookingKeys } from '@/features/booking/api';
import { useApi } from '@/lib/session';

/** Après un changement : la liste des proches et les rendez-vous affichés à l'accueil. */
function useRefreshFamily() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: bookingKeys.family });
    void qc.invalidateQueries({ queryKey: bookingKeys.myAppointments });
  };
}

/** Proche jamais venu au cabinet (ex. un enfant) : un nouveau dossier, géré par ce compte. */
export function useAddDependent() {
  const api = useApi();
  const refresh = useRefreshFamily();
  return useMutation({
    mutationFn: (body: AddDependentRequest) => api.post<FamilyMemberDto>('/me/family', body),
    onSuccess: refresh,
  });
}

/** Proche déjà suivi au cabinet : code remis à l'accueil et sa date de naissance. */
export function useLinkDependent() {
  const api = useApi();
  const refresh = useRefreshFamily();
  return useMutation({
    mutationFn: (body: LinkDependentRequest) => api.post<FamilyMemberDto>('/me/family/link', body),
    onSuccess: refresh,
  });
}

/** Retirer un proche de ce compte : son dossier reste au cabinet. */
export function useRemoveDependent() {
  const api = useApi();
  const refresh = useRefreshFamily();
  return useMutation({
    mutationFn: (patientId: string) => api.delete<void>(`/me/family/${patientId}`),
    onSuccess: refresh,
  });
}
