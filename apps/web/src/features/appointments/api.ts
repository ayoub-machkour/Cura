import type { AppointmentDto, AppointmentTypeDto } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { StaffRole } from '@/features/auth/session';
import { fetchAllPages } from '@/lib/api/paginate';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { ACTION_STATUS, markOwnAction } from '@/features/notifications/team';

/** Étapes du parcours de visite (routes POST /appointments/:id/<action>). */
export type VisitAction = 'confirm' | 'check-in' | 'start' | 'complete' | 'no-show';

export const VISIT_ACTION_LABELS: Record<VisitAction, string> = {
  confirm: 'Confirmer',
  'check-in': 'Arrivé',
  start: 'Appeler',
  complete: 'Terminer',
  'no-show': 'Absent',
};

/** Qui peut faire quoi : miroir exact des rôles autorisés par l'API. */
const PERMISSIONS: Record<VisitAction | 'cancel' | 'walk-in' | 'book', readonly StaffRole[]> = {
  confirm: ['secretary', 'admin', 'doctor'],
  'check-in': ['secretary', 'admin', 'doctor'],
  start: ['doctor', 'admin'],
  complete: ['doctor', 'admin'],
  'no-show': ['secretary', 'admin', 'doctor'],
  cancel: ['secretary', 'admin', 'doctor'],
  'walk-in': ['secretary', 'admin', 'doctor'],
  book: ['secretary', 'admin', 'doctor'],
};

export const canDo = (role: StaffRole, action: keyof typeof PERMISSIONS) => PERMISSIONS[action].includes(role);

/**
 * Transition de statut avec verrouillage optimiste : si un collègue a modifié le RDV entre-temps,
 * l'API répond 409 STALE_VERSION au lieu d'écraser son action ; la vue est alors rechargée.
 */
export function useVisitTransition(doctorId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, version }: { id: string; action: VisitAction; version: number }) => {
      // Avant l'envoi : l'événement temps réel peut arriver avant la réponse.
      markOwnAction(id, ACTION_STATUS[action]);
      return api.post<AppointmentDto>(`/appointments/${id}/${action}`, { expectedVersion: version });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.doctor(doctorId) }),
  });
}

export function useCancelAppointment(doctorId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      api.post<AppointmentDto>(`/appointments/${id}/cancel`, reason ? { reason } : {}),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.doctor(doctorId) }),
  });
}

/** Soins d'un médecin (ses soins + motifs communs), ou de tout le cabinet (null) ; actifs ou non. */
export function useAppointmentTypes(doctorId: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.appointmentTypes(doctorId),
    queryFn: ({ signal }) => fetchAllPages<AppointmentTypeDto>(api, '/appointment-types', { doctorId }, signal),
    staleTime: 5 * 60_000,
  });
}

/** Accès rapide id → soin, pour afficher libellé et couleur dans la file et l'agenda. */
export function useAppointmentTypeMap(doctorId: string | null): Map<string, AppointmentTypeDto> {
  const { data = [] } = useAppointmentTypes(doctorId);
  return new Map(data.map((t) => [t.id, t]));
}
