import type { AppointmentStatus } from '@cura/shared';
import { localized } from '@/i18n';
import type { StatusFilter } from './status';

/** Statuts, origines et filtres des rendez-vous, dans la langue de l'utilisateur. */
export const appointmentText = localized(
  {
    status: {
      scheduled: 'Prévu',
      confirmed: 'Confirmé',
      checked_in: 'En salle d’attente',
      in_consultation: 'En consultation',
      completed: 'Terminé',
      cancelled: 'Annulé',
      no_show: 'Absent',
    } satisfies Record<AppointmentStatus, string>,
    source: { mobile: 'Application', desk: 'Accueil', phone: 'Téléphone' },
    filters: {
      all: 'Tous',
      to_confirm: 'À confirmer',
      confirmed: 'Confirmés',
      present: 'Au cabinet',
      walk_in: 'Sans RDV',
      completed: 'Terminés',
      cancelled: 'Annulés',
      no_show: 'Absents',
    } satisfies Record<StatusFilter, string>,
  },
  {
    status: {
      scheduled: 'مبرمج',
      confirmed: 'متأكد',
      checked_in: 'فقاعة الانتظار',
      in_consultation: 'فالفحص',
      completed: 'سالا',
      cancelled: 'ملغي',
      no_show: 'ماجاش',
    },
    source: { mobile: 'التطبيق', desk: 'الاستقبال', phone: 'التيليفون' },
    filters: {
      all: 'كلشي',
      to_confirm: 'خصهم يتأكدو',
      confirmed: 'متأكدين',
      present: 'فالعيادة',
      walk_in: 'بلا موعد',
      completed: 'سالاو',
      cancelled: 'ملغيين',
      no_show: 'ماجاوش',
    },
  },
);
