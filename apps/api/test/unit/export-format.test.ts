/**
 * Export « Mes données » : heures du cabinet avec leur décalage, libellés dans la langue du compte,
 * ordre des champs stable, rien d'interne.
 */
import { describe, expect, it } from 'vitest';
import { formatExport, localStamp, type RawPerson } from '../../src/modules/privacy/export-format';

const MEHDI: RawPerson & { relationship: string | null } = {
  relationship: null,
  identity: {
    firstName: 'Mehdi',
    lastName: 'Berrada',
    birthDate: '2001-05-05',
    sex: 'M',
    phone: '+212612000106',
    email: null,
    nationalId: null,
    coverage: null,
    createdAt: new Date('2026-12-01T23:07:57.318931Z'),
  },
  appointments: [
    {
      startsAt: new Date('2026-12-02T16:00:00Z'),
      endsAt: new Date('2026-12-02T16:30:00Z'),
      status: 'confirmed',
      care: 'Consultation',
      doctor: 'Dr Karim Benali',
      bookedFrom: 'desk',
      walkIn: false,
      cancelledAt: null,
      cancelReason: null,
      note: null,
    },
  ],
  healthEntries: [
    { kind: 'medication', label: 'doliprane', year: 2023, month: 2, status: null, relative: null, detail: null, updatedAt: new Date('2026-12-04T20:19:23Z') },
  ],
  measurements: [{ measuredOn: '2026-12-04', heightCm: 175, weightKg: 68 }],
  lifestyle: { tobacco: 'never', alcohol: 'never', activity: 'never', updatedAt: new Date('2026-12-04T20:20:04Z') },
  medicalProfile: null,
  documents: [
    {
      title: 'Ordonnance',
      category: 'prescription',
      type: 'image/jpeg',
      sizeBytes: 487063,
      documentDate: '2026-12-04',
      addedBy: 'patient',
      addedAt: new Date('2026-12-04T20:20:51Z'),
    },
  ],
  waitlist: [{ doctor: 'Dr Karim Benali', from: '2026-12-06', to: '2026-12-20', moment: 'morning', status: 'cancelled', createdAt: new Date('2026-12-06T15:47:59Z') }],
};

const run = (locale: 'fr' | 'ar', timeZone = 'Europe/Paris') =>
  formatExport({
    now: new Date('2026-12-06T16:22:23.828Z'),
    timeZone,
    account: { email: 'mehdi@cura.test', createdAt: new Date('2026-12-04T20:11:30.041Z'), locale },
    people: [MEHDI],
  });

describe('export de mes données', () => {
  it('heures du cabinet avec leur décalage, à la seconde (règles de fuseau stables pour le test)', () => {
    const data = run('fr');
    expect(data.timeZone).toBe('Europe/Paris');
    expect(data.exportedAt).toBe('2026-12-06T17:22:23+01:00');
    expect(data.people[0]!.appointments[0]).toMatchObject({ startsAt: '2026-12-02T17:00:00+01:00', endsAt: '2026-12-02T17:30:00+01:00' });
    expect(data.people[0]!.identity.createdAt).toBe('2026-12-02T00:07:57+01:00');
    // Heure d'été, décalage négatif, UTC.
    expect(localStamp(new Date('2026-07-01T10:00:00Z'), 'Europe/Paris')).toBe('2026-07-01T12:00:00+02:00');
    expect(localStamp(new Date('2026-07-01T10:00:00Z'), 'America/New_York')).toBe('2026-07-01T06:00:00-04:00');
    expect(localStamp(new Date('2026-07-01T10:00:00.999Z'), 'UTC')).toBe('2026-07-01T10:00:00+00:00');
  });

  it('chaque code suivi de son libellé en darija, champs dans un ordre stable, vides retirés', () => {
    const p = run('ar').people[0]!;
    expect(Object.keys(p.identity)).toEqual(['firstName', 'lastName', 'birthDate', 'sex', 'sexLabel', 'phone', 'createdAt']);
    expect(p.identity.sexLabel).toBe('ذكر');
    expect(p.appointments[0]).toMatchObject({ status: 'confirmed', statusLabel: 'مأكد', bookedFrom: 'desk', bookedFromLabel: 'فالعيادة' });
    expect(p.healthEntries[0]).toMatchObject({ kind: 'medication', kindLabel: 'الدوا الدائم' });
    expect(p.lifestyle).toMatchObject({ tobacco: 'never', tobaccoLabel: 'عمري', activityLabel: 'والو' });
    expect(p.documents[0]).toMatchObject({ category: 'prescription', categoryLabel: 'وصفة طبية', addedByLabel: 'نتا' });
    expect(p.waitlist[0]).toMatchObject({ moment: 'morning', momentLabel: 'الصباح', status: 'cancelled', statusLabel: 'تحيد' });
  });

  it('rien d’interne : ni nom de fichier stocké, ni identifiant', () => {
    const text = JSON.stringify(run('fr'));
    expect(text).not.toContain('fileName');
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
