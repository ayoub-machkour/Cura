import type { AppointmentStatus } from '@cura/shared';
import type { BadgeTone } from '@/components/ui/badge';

/** Libellés et couleurs des statuts : une seule définition pour toute l'application. */
export const STATUS: Record<AppointmentStatus, { label: string; tone: BadgeTone }> = {
  scheduled: { label: 'Prévu', tone: 'neutral' },
  confirmed: { label: 'Confirmé', tone: 'info' },
  checked_in: { label: 'En salle d’attente', tone: 'warning' },
  in_consultation: { label: 'En consultation', tone: 'primary' },
  completed: { label: 'Terminé', tone: 'success' },
  cancelled: { label: 'Annulé', tone: 'neutral' },
  no_show: { label: 'Absent', tone: 'danger' },
};

/** Statuts « actifs » : le RDV occupe le créneau. */
export const ACTIVE_STATUSES: ReadonlySet<AppointmentStatus> = new Set(['scheduled', 'confirmed', 'checked_in', 'in_consultation']);

export const SOURCE_LABELS = { mobile: 'Application', desk: 'Accueil', phone: 'Téléphone' } as const;

/**
 * Filtres du guichet sur l'agenda (« qui n'a pas encore confirmé ? », « les annulés du jour »…).
 * « Sans RDV » : patient venu sans rendez-vous (aucun créneau).
 */
export const STATUS_FILTERS = [
  { id: 'all', label: 'Tous' },
  { id: 'to_confirm', label: 'À confirmer' },
  { id: 'confirmed', label: 'Confirmés' },
  { id: 'present', label: 'Au cabinet' },
  { id: 'walk_in', label: 'Sans RDV' },
  { id: 'completed', label: 'Terminés' },
  { id: 'cancelled', label: 'Annulés' },
  { id: 'no_show', label: 'Absents' },
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number]['id'];
export const isStatusFilter = (v: string | null): v is StatusFilter => STATUS_FILTERS.some((f) => f.id === v);

export function matchesStatusFilter(a: { status: AppointmentStatus; slotId: string | null }, filter: StatusFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'to_confirm':
      return a.status === 'scheduled';
    case 'present':
      return a.status === 'checked_in' || a.status === 'in_consultation';
    case 'walk_in':
      return a.slotId === null;
    default:
      return a.status === filter;
  }
}
