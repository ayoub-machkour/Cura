import type { NotificationKindValue } from '../constraints';
import { formatDayLong, formatTime } from './dates';

export interface NotificationView {
  title: string;
  body: string;
}

/**
 * Texte d'une notification, identique sur le site et dans l'application.
 * `who` : nom affiché du patient (« Amina El Amrani » au cabinet ; « Vous » ou le prénom d'un proche côté patient).
 */
export function describeNotification(
  n: { kind: NotificationKindValue; startsAt: string | null },
  ctx: { who: string; tz: string; service?: string; doctor?: string },
): NotificationView {
  const when = n.startsAt ? `${formatDayLong(n.startsAt, ctx.tz)} à ${formatTime(n.startsAt, ctx.tz)}` : '';
  const detail = [when, ctx.service, ctx.doctor].filter(Boolean).join(' · ');
  const line = (subject: string) => [subject, detail].filter(Boolean).join(' · ');
  switch (n.kind) {
    case 'booked_online':
      return { title: 'Nouveau rendez-vous en ligne', body: line(ctx.who) };
    case 'cancelled_by_patient':
      return { title: 'Rendez-vous annulé par le patient', body: line(ctx.who) };
    case 'confirmed_by_patient':
      return { title: 'Présence confirmée par le patient', body: line(ctx.who) };
    case 'booked_by_cabinet':
      return { title: 'Nouveau rendez-vous', body: line(`Pour ${ctx.who}`) };
    case 'follow_up_scheduled':
      return { title: 'Rendez-vous de contrôle fixé par le médecin', body: line(`Pour ${ctx.who}`) };
    case 'cancelled_by_cabinet':
      return { title: 'Rendez-vous annulé par le cabinet', body: line(`Pour ${ctx.who}`) };
    case 'confirmed_by_cabinet':
      return { title: 'Rendez-vous confirmé par le cabinet', body: line(`Pour ${ctx.who}`) };
  }
}
