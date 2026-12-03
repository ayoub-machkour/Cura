import { describe, expect, it } from 'vitest';
import { NOTIFICATION_KINDS } from '../constraints';
import { describeNotification } from './notifications';

const AT = '2030-06-20T09:30:00.000Z';

describe('describeNotification', () => {
  it('cabinet : nom du patient, date, soin', () => {
    expect(describeNotification({ kind: 'booked_online', startsAt: AT }, { who: 'Amina El Amrani', tz: 'UTC', service: 'Consultation' })).toEqual({
      title: 'Nouveau rendez-vous en ligne',
      body: 'Amina El Amrani · jeudi 20 juin 2030 à 09:30 · Consultation',
    });
  });

  it('patient : pour qui, et avec quel médecin', () => {
    expect(describeNotification({ kind: 'follow_up_scheduled', startsAt: AT }, { who: 'Yasmine', tz: 'UTC', doctor: 'Dr Benali' })).toEqual({
      title: 'Rendez-vous de contrôle fixé par le médecin',
      body: 'Pour Yasmine · jeudi 20 juin 2030 à 09:30 · Dr Benali',
    });
  });

  it('chaque type a un titre, sans tiret cadratin', () => {
    for (const kind of NOTIFICATION_KINDS) {
      const { title, body } = describeNotification({ kind, startsAt: null }, { who: 'Amina', tz: 'UTC' });
      expect(title.length).toBeGreaterThan(5);
      expect(`${title}${body}`).not.toContain('\u2014');
    }
  });
});
