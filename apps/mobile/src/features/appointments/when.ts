import { getDisplayLocale, INTL_LOCALE, localDate } from '@cura/shared';
import type { Messages } from '@/i18n';

const DAY_MS = 86_400_000;
const parts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const locale = INTL_LOCALE[getDisplayLocale()];
  const key = locale + tz + JSON.stringify(options);
  let f = parts.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone: tz, ...options });
    parts.set(key, f);
  }
  return f;
}

/** Bloc date d'une carte : « 20 » et « JUIN » (fuseau du cabinet). */
export function dateBlock(iso: string, tz: string): { day: string; month: string } {
  const d = new Date(iso);
  return {
    day: fmt(tz, { day: 'numeric' }).format(d),
    month: fmt(tz, { month: 'short' }).format(d).replace('.', '').replace(/[‎‏]/g, '').toUpperCase(),
  };
}

/** « Aujourd’hui », « Demain », « Dans 3 jours », « Hier », « Il y a 5 jours » (jours du calendrier du cabinet). */
export function relativeDay(iso: string, tz: string, t: Messages['appointment'], now: Date = new Date()): string {
  const days = Math.round(
    (Date.parse(`${localDate(new Date(iso), tz)}T00:00:00Z`) - Date.parse(`${localDate(now, tz)}T00:00:00Z`)) / DAY_MS,
  );
  if (days === 0) return t.today;
  if (days === 1) return t.tomorrow;
  if (days === -1) return t.yesterday;
  return days > 0 ? t.inDays(days) : t.daysAgo(-days);
}
