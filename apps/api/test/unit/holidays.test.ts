/** Jours fériés marocains : fêtes nationales fixes, fêtes religieuses estimées (lune). */
import { describe, expect, it } from 'vitest';
import { holidaysBetween, moroccanHolidays } from '../../src/modules/closures/holidays';

describe('jours fériés marocains', () => {
  it('fêtes nationales à date fixe, dont le Nouvel An amazigh et la Fête de l’Unité', () => {
    const fixed = moroccanHolidays(2027).filter((h) => !h.estimated);
    expect(fixed.map((h) => h.date)).toEqual([
      '2027-01-01',
      '2027-01-11',
      '2027-01-14',
      '2027-05-01',
      '2027-07-30',
      '2027-08-14',
      '2027-08-20',
      '2027-08-21',
      '2027-10-31',
      '2027-11-06',
      '2027-11-18',
    ]);
  });

  it('fêtes religieuses estimées, comme les dates observées au Maroc en 2025', () => {
    const religious = moroccanHolidays(2025).filter((h) => h.estimated);
    const first = (key: string) => religious.find((h) => h.key === key)?.date;
    // Dates annoncées au Maroc en 2025.
    expect(first('eid_al_fitr')).toBe('2025-03-31');
    expect(first('eid_al_adha')).toBe('2025-06-07');
    expect(first('islamic_new_year')).toBe('2025-06-27');
    expect(religious.filter((h) => h.key === 'eid_al_fitr')).toHaveLength(2);
    expect(religious.filter((h) => h.key === 'mawlid')).toHaveLength(2);
  });

  it('sur une période à cheval sur deux années', () => {
    expect(holidaysBetween('2026-12-20', '2027-01-12').map((h) => h.key)).toEqual(['new_year', 'independence_manifesto']);
  });
});
