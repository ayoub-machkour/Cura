/**
 * Alertes d'équipe (en direct, non enregistrées dans l'historique) : le médecin et l'accueil
 * savent ce que fait l'autre sans se déplacer.
 *  - médecin : un patient arrive en salle d'attente (accueil ou patient sans rendez-vous) ;
 *  - accueil (secrétaire, administrateur) : le médecin appelle un patient, puis termine la consultation.
 * Jamais pour ses propres actions : chaque poste mémorise brièvement ce qu'il vient de faire.
 */
import type { AppointmentEventData, AppointmentStatus, RealtimeEventType } from '@cura/shared';
import type { StaffRole } from '@/features/auth/session';

export type TeamNoticeKind = 'arrived' | 'called' | 'finished';

const FOR_DOCTOR: readonly StaffRole[] = ['doctor'];
const FOR_DESK: readonly StaffRole[] = ['secretary', 'admin'];

export function teamNotice(
  role: StaffRole,
  type: RealtimeEventType,
  data: Pick<AppointmentEventData, 'status' | 'previousStatus' | 'actor'>,
): TeamNoticeKind | null {
  if (data.actor === 'patient') return null;
  const is = (roles: readonly StaffRole[]) => roles.includes(role);
  if (data.status === 'checked_in' && (type === 'appointment.booked' || data.previousStatus !== 'checked_in')) {
    return is(FOR_DOCTOR) ? 'arrived' : null;
  }
  if (type !== 'appointment.status_changed') return null;
  if (data.status === 'in_consultation') return is(FOR_DESK) ? 'called' : null;
  if (data.status === 'completed') return is(FOR_DESK) ? 'finished' : null;
  return null;
}

/** Actions faites depuis CE poste (rendez-vous + statut visé), oubliées après une minute. */
const OWN_TTL_MS = 60_000;
const own = new Map<string, number>();
const ownKey = (appointmentId: string, status: AppointmentStatus) => `${appointmentId}:${status}`;

export function markOwnAction(appointmentId: string, status: AppointmentStatus, now = Date.now()): void {
  for (const [k, at] of own) if (now - at > OWN_TTL_MS) own.delete(k);
  own.set(ownKey(appointmentId, status), now);
}

export function isOwnAction(appointmentId: string, status: AppointmentStatus, now = Date.now()): boolean {
  const at = own.get(ownKey(appointmentId, status));
  return at !== undefined && now - at <= OWN_TTL_MS;
}

/** Statut visé par chaque étape du parcours (pour reconnaître ses propres actions). */
export const ACTION_STATUS = {
  confirm: 'confirmed',
  'check-in': 'checked_in',
  start: 'in_consultation',
  complete: 'completed',
  'no-show': 'no_show',
} as const satisfies Record<string, AppointmentStatus>;
