import { fr } from '@/i18n/fr';
import { dateBlock, relativeDay } from './when';

describe('dates des cartes', () => {
  it('bloc date dans le fuseau du cabinet', () => {
    expect(dateBlock('2030-06-20T09:00:00.000Z', 'UTC')).toEqual({ day: '20', month: 'JUIN' });
    // 23 h 30 UTC le 31 décembre = déjà le 1er janvier à Paris.
    expect(dateBlock('2030-12-31T23:30:00.000Z', 'Europe/Paris')).toEqual({ day: '1', month: 'JANV' });
  });

  it.each([
    ['2030-06-20T18:00:00.000Z', 'Aujourd’hui'],
    ['2030-06-21T08:00:00.000Z', 'Demain'],
    ['2030-06-24T08:00:00.000Z', 'Dans 4 jours'],
    ['2030-06-19T08:00:00.000Z', 'Hier'],
    ['2030-06-15T08:00:00.000Z', 'Il y a 5 jours'],
  ])('%s → %s', (iso, expected) => {
    expect(relativeDay(iso, 'UTC', fr.appointment, new Date('2030-06-20T09:00:00.000Z'))).toBe(expected);
  });
});
