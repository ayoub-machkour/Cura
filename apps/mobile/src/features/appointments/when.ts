import { localDate } from '@cura/shared';

const DAY_MS = 86_400_000;
const parts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = tz + JSON.stringify(options);
  let f = parts.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('fr-FR', { timeZone: tz, ...options });
    parts.set(key, f);
  }
  return f;
}

/** Bloc date d'une carte : « 20 » et « JUIN » (fuseau du cabinet). */
export function dateBlock(iso: string, tz: string): { day: string; month: string } {
  const d = new Date(iso);
  return {
    day: fmt(tz, { day: 'numeric' }).format(d),
    month: fmt(tz, { month: 'short' }).format(d).replace('.', '').toUpperCase(),
  };
}

/** « Aujourd’hui », « Demain », « Dans 3 jours », « Hier », « Il y a 5 jours » (jours du calendrier du cabinet). */
export function relativeDay(iso: string, tz: string, now: Date = new Date()): string {
  const days = Math.round(
    (Date.parse(`${localDate(new Date(iso), tz)}T00:00:00Z`) - Date.parse(`${localDate(now, tz)}T00:00:00Z`)) / DAY_MS,
  );
  if (days === 0) return 'Aujourd’hui';
  if (days === 1) return 'Demain';
  if (days === -1) return 'Hier';
  return days > 0 ? `Dans ${days} jours` : `Il y a ${-days} jours`;
}
