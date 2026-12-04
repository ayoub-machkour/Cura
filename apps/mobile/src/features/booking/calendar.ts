/**
 * Calendrier de réservation, fonctions PURES (testées sans écran).
 * Tout est calculé dans le FUSEAU DU CABINET : un patient en voyage voit les heures du cabinet.
 */
import { addDays, getDisplayLocale, INTL_LOCALE, localDate, type SlotDto } from '@cura/shared';

export type Period = 'all' | 'morning' | 'afternoon';

export const PERIODS: readonly Period[] = ['all', 'morning', 'afternoon'];

export interface CalendarDay {
  date: string; // YYYY-MM-DD, jour du cabinet
  weekday: string; // « lun. »
  dayOfMonth: string; // « 16 »
  month: string; // « déc. »
  available: number;
}

/** Heure locale (0–23) d'un créneau dans le fuseau du cabinet. */
export function localHour(iso: string, tz: string): number {
  // formatToParts : le format français ajoute « h » (« 10 h ») ; on ne garde que le nombre.
  const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return Number(parts.find((p) => p.type === 'hour')?.value);
}

/** Les `count` prochains jours à partir de `from`, avec leur nombre de créneaux libres. */
export function buildDays(slots: readonly SlotDto[], tz: string, from: string, count: number): CalendarDay[] {
  const perDay = new Map<string, number>();
  for (const s of slots) {
    const d = localDate(new Date(s.startsAt), tz);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(from, i);
    // Midi UTC : jamais de bascule de jour, quel que soit le fuseau d'affichage.
    const noon = new Date(`${date}T12:00:00Z`);
    // Libellés dans la langue de l'application (« lun. » ou « الاثنين »), sans marques de direction.
    const part = (o: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(INTL_LOCALE[getDisplayLocale()], { timeZone: 'UTC', ...o }).format(noon).replace(/[‎‏]/g, '');
    return {
      date,
      weekday: part({ weekday: 'short' }),
      dayOfMonth: part({ day: 'numeric' }),
      month: part({ month: 'short' }),
      available: perDay.get(date) ?? 0,
    };
  });
}

/** Créneaux d'un jour du cabinet, filtrés par moment de la journée, triés par heure. */
export function slotsOfDay(slots: readonly SlotDto[], date: string, tz: string, period: Period): SlotDto[] {
  return slots
    .filter((s) => localDate(new Date(s.startsAt), tz) === date)
    .filter((s) => {
      if (period === 'all') return true;
      const h = localHour(s.startsAt, tz);
      return period === 'morning' ? h < 12 : h >= 12;
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Premier jour ayant au moins un créneau libre (jour présélectionné). */
export const firstAvailableDay = (days: readonly CalendarDay[]) => days.find((d) => d.available > 0)?.date ?? days[0]?.date ?? null;
