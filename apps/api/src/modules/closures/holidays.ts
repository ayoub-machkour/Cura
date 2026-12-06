/**
 * Jours fériés marocains (fonction pure).
 *  - Fêtes nationales : dates fixes.
 *  - Fêtes religieuses : elles suivent l'observation de la lune, annoncée la veille par le ministère
 *    des Habous. Date ESTIMÉE à partir du calendrier hégirien (Umm al-Qura) plus un jour, ce qui
 *    correspond le plus souvent au Maroc ; le cabinet corrige si l'annonce officielle diffère.
 */
import type { HolidayKey } from '@cura/shared';

export interface Holiday {
  date: string;
  key: HolidayKey;
  estimated: boolean;
}

const FIXED: readonly (readonly [string, HolidayKey])[] = [
  ['01-01', 'new_year'],
  ['01-11', 'independence_manifesto'],
  ['01-14', 'amazigh_new_year'],
  ['05-01', 'labour_day'],
  ['07-30', 'throne_day'],
  ['08-14', 'oued_eddahab'],
  ['08-20', 'revolution_day'],
  ['08-21', 'youth_day'],
  ['10-31', 'unity_day'],
  ['11-06', 'green_march'],
  ['11-18', 'independence_day'],
];

/** [mois hégirien, jour, nombre de jours fériés] */
const RELIGIOUS: readonly (readonly [HolidayKey, number, number, number])[] = [
  ['eid_al_fitr', 10, 1, 2],
  ['eid_al_adha', 12, 10, 2],
  ['islamic_new_year', 1, 1, 1],
  ['mawlid', 3, 12, 2],
];

/** Décalage habituel du Maroc sur le calendrier Umm al-Qura (observation locale de la lune). */
const MOROCCO_SHIFT_DAYS = 1;
const DAY = 86_400_000;

const hijri = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function moroccanHolidays(year: number): Holiday[] {
  const days: Holiday[] = FIXED.map(([md, key]) => ({ date: `${year}-${md}`, key, estimated: false }));
  // On parcourt l'année (et la fin de la précédente, à cause du décalage) en calendrier hégirien.
  for (let t = Date.UTC(year, 0, 1) - 3 * DAY; t < Date.UTC(year + 1, 0, 1); t += DAY) {
    const parts = Object.fromEntries(hijri.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    for (const [key, month, day, length] of RELIGIOUS) {
      if (Number(parts.month) !== month || Number(parts.day) !== day) continue;
      for (let i = 0; i < length; i++) {
        const date = isoDay(t + (MOROCCO_SHIFT_DAYS + i) * DAY);
        if (date.startsWith(`${year}-`)) days.push({ date, key, estimated: true });
      }
    }
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

/** Jours fériés compris entre deux dates (incluses), toutes années confondues. */
export function holidaysBetween(from: string, to: string): Holiday[] {
  const out: Holiday[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const h of moroccanHolidays(y)) if (h.date >= from && h.date <= to) out.push(h);
  }
  return out;
}
