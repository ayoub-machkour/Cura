import type { SlotDto } from '@cura/shared';
import { buildDays, firstAvailableDay, localHour, slotsOfDay } from './calendar';

const slot = (startsAt: string, id = startsAt): SlotDto => ({ id, doctorId: 'd', startsAt, endsAt: startsAt });

describe('calendrier de réservation', () => {
  const slots = [
    slot('2030-06-17T08:00:00.000Z'), // 10:00 à Paris (été)
    slot('2030-06-17T13:30:00.000Z'), // 15:30
    slot('2030-06-17T09:30:00.000Z'), // 11:30
    slot('2030-06-19T07:00:00.000Z'), // 09:00
    slot('2030-06-19T22:30:00.000Z'), // 00:30 le 20 à Paris
  ];
  const tz = 'Europe/Paris';

  it('jours consécutifs avec le nombre de créneaux libres, comptés dans le fuseau du cabinet', () => {
    const days = buildDays(slots, tz, '2030-06-17', 4);
    expect(days.map((d) => [d.date, d.available])).toEqual([
      ['2030-06-17', 3],
      ['2030-06-18', 0],
      ['2030-06-19', 1],
      ['2030-06-20', 1], // 22:30 UTC = 00:30 le lendemain à Paris
    ]);
    expect(days[0]).toMatchObject({ weekday: 'lun.', dayOfMonth: '17', month: 'juin' });
  });

  it('filtre matin / après-midi, triés par heure', () => {
    expect(slotsOfDay(slots, '2030-06-17', tz, 'morning').map((s) => s.startsAt)).toEqual([
      '2030-06-17T08:00:00.000Z',
      '2030-06-17T09:30:00.000Z',
    ]);
    expect(slotsOfDay(slots, '2030-06-17', tz, 'afternoon').map((s) => s.startsAt)).toEqual(['2030-06-17T13:30:00.000Z']);
    expect(slotsOfDay(slots, '2030-06-17', tz, 'all')).toHaveLength(3);
    expect(slotsOfDay(slots, '2030-06-18', tz, 'all')).toEqual([]);
  });

  it('heure locale du cabinet, pas celle du téléphone', () => {
    expect(localHour('2030-06-17T08:00:00.000Z', 'Europe/Paris')).toBe(10);
    expect(localHour('2030-06-17T08:00:00.000Z', 'Asia/Tokyo')).toBe(17);
  });

  it('jour présélectionné : le premier qui a de la place', () => {
    expect(firstAvailableDay(buildDays(slots, tz, '2030-06-18', 3))).toBe('2030-06-19');
    expect(firstAvailableDay(buildDays([], tz, '2030-06-18', 3))).toBe('2030-06-18');
  });
});
