import type { NotificationKindValue } from '../constraints';
import { formatDateShort, formatDayLong, formatTime } from './dates';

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

/**
 * Ancienneté d'une notification, façon fil d'actualité : « à l’instant », « il y a 5 min »,
 * « il y a 3 h », « hier à 14:05 », puis la date (dans le fuseau du cabinet).
 */
export function formatTimeAgo(iso: string, tz: string, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  if (minutes < 6 * 60) return `il y a ${Math.floor(minutes / 60)} h`;
  const day = (d: string | Date) => formatDateShort(d, tz);
  if (day(iso) === day(now)) return `aujourd’hui à ${formatTime(iso, tz)}`;
  if (day(iso) === day(new Date(now.getTime() - 86_400_000))) return `hier à ${formatTime(iso, tz)}`;
  return `${day(iso)} à ${formatTime(iso, tz)}`;
}

/** Pastille des non lues : « 99+ » au-delà (le serveur plafonne le décompte à 100). */
export const unreadBadge = (count: number) => (count > 99 ? '99+' : String(count));
