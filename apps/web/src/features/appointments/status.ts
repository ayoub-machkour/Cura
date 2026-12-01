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
