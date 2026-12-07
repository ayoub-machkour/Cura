import { describe, expect, it } from 'vitest';
import { AccessTokenService } from '../../src/common/security/tokens';
import { AppointmentActionTokens } from '../../src/modules/reminders/action-tokens';
import { retryDelayMs } from '../../src/modules/reminders/reminder-dispatcher';
import { buildReminderEmail, relativeDayLabel } from '../../src/modules/reminders/reminder-email';
import { buildReminderPush } from '../../src/modules/reminders/reminder-push';
import { buildVisitPush, type VisitPushEvent } from '../../src/modules/reminders/visit-push';

const VISIT_EVENTS: VisitPushEvent[] = [
  'called',
  'completed',
  'delayed',
  'late',
  'announced_delay',
  'cancelled_by_patient',
  'cancelled_by_cabinet',
  'rescheduled_by_cabinet',
  'missed',
];

const AID = '3f1c2a6e-8b4d-4c1a-9e2f-1a2b3c4d5e6f';
const base = {
  clinicName: 'Cabinet Cura',
  patientFirstName: 'Yasmine',
  patientLastName: 'Amrani',
  doctorLastName: 'Alaoui',
  serviceLabel: 'Consultation',
  startsAt: new Date('2030-01-20T09:00:00Z'), // 10:00 à Paris
  timezone: 'Europe/Paris',
  now: new Date('2030-01-19T09:00:00Z'),
  confirmUrl: 'https://app.cura.test/rendez-vous/action?token=c',
  cancelUrl: 'https://app.cura.test/rendez-vous/action?token=x',
  manageUrl: 'https://app.cura.test/rendez-vous',
};

describe('contenu de l’email de rappel', () => {
  it('J-1 : sujet clair, heure locale du cabinet, prénom du patient', () => {
    const email = buildReminderEmail(base);
    expect(email.subject).toBe('Rappel : rendez-vous de Yasmine demain à 10:00 avec Dr Alaoui');
    expect(email.text).toContain('dimanche 20 janvier 2030 à 10:00');
    expect(email.text).toContain('Motif : Consultation');
    expect(email.html).toContain('Confirmer ma présence');
    expect(email.html).toContain('href="https://app.cura.test/rendez-vous/action?token=x"');
  });

  it('H-2 : « aujourd’hui » ; RDV déjà confirmé → pas de bouton Confirmer', () => {
    const email = buildReminderEmail({ ...base, now: new Date('2030-01-20T07:00:00Z'), confirmUrl: null });
    expect(email.subject).toContain('aujourd’hui à 10:00');
    expect(email.html).not.toContain('Confirmer ma présence');
    expect(email.text).toContain('Votre présence est déjà confirmée');
  });

  it('« demain » se calcule sur le calendrier LOCAL du cabinet, pas sur 24 h', () => {
    // 23:30 à Paris le 19, RDV le 20 à 08:00 : c'est bien « demain » (8 h 30 plus tard).
    expect(relativeDayLabel(new Date('2030-01-20T07:00:00Z'), new Date('2030-01-19T22:30:00Z'), 'Europe/Paris')).toBe('demain');
    // Même écart, mais à 00:30 à Paris le 20 : c'est « aujourd'hui ».
    expect(relativeDayLabel(new Date('2030-01-20T07:00:00Z'), new Date('2030-01-19T23:30:00Z'), 'Europe/Paris')).toBe('aujourd’hui');
    expect(relativeDayLabel(new Date('2030-01-25T09:00:00Z'), new Date('2030-01-20T09:00:00Z'), 'Europe/Paris')).toBe('le vendredi 25 janvier');
  });

  it('adresse du cabinet et itinéraire (seulement si la position est connue)', () => {
    const directions = { googleMaps: 'https://www.google.com/maps/dir/?api=1&destination=33.5,-7.5', waze: 'https://waze.com/ul?ll=33.5,-7.5&navigate=yes' };
    const email = buildReminderEmail({ ...base, cabinetAddress: '12 bd Zerktouni, Casablanca', directions });
    expect(email.text).toContain('Adresse : 12 bd Zerktouni, Casablanca');
    expect(email.text).toContain(`Itinéraire : Waze ${directions.waze}`);
    expect(email.html).toContain('href="https://waze.com/ul?ll=33.5,-7.5&amp;navigate=yes"');
    const ar = buildReminderEmail({ ...base, cabinetAddress: '12 bd Zerktouni', directions }, 'ar');
    expect(ar.text).toContain('العنوان : 12 bd Zerktouni');
    expect(ar.html).toContain('https://www.google.com/maps/dir/');
    const noLocation = buildReminderEmail({ ...base, cabinetAddress: '12 bd Zerktouni', directions: null });
    expect(noLocation.html).not.toContain('Itinéraire');
  });

  it('couverture connue : rappel d’apporter la carte et la feuille de soins ; rien sans couverture', () => {
    const cnss = buildReminderEmail({ ...base, coverage: 'cnss' });
    expect(cnss.text).toContain('N’oubliez pas votre carte CNSS (AMO) et votre feuille de soins.');
    expect(cnss.html).toContain('N’oubliez pas votre carte CNSS (AMO)');
    expect(buildReminderEmail({ ...base, coverage: 'private' }).text).toContain('votre attestation d’assurance');
    expect(buildReminderEmail({ ...base, coverage: 'cnops' }, 'ar').text).toContain('ما تنساش بطاقة التغطية الصحية ديالك وورقة العلاج.');
    for (const coverage of [null, 'none'] as const) expect(buildReminderEmail({ ...base, coverage }).text).not.toContain('N’oubliez pas');
  });

  it('échappe toute valeur insérée dans le HTML', () => {
    const email = buildReminderEmail({ ...base, clinicName: 'Cabinet <b>"Cura"</b>', serviceLabel: 'Soin & suivi' });
    expect(email.html).toContain('Cabinet &lt;b&gt;&quot;Cura&quot;&lt;/b&gt;');
    expect(email.html).toContain('Soin &amp; suivi');
    expect(email.html).not.toContain('<b>"Cura"</b>');
  });
});

describe('rappel en darija (langue du compte)', () => {
  it('email : lettres arabes, de droite à gauche, mêmes liens', () => {
    const email = buildReminderEmail(base, 'ar');
    expect(email.subject).toBe('تذكير: عندك موعد غدا على 10:00');
    expect(email.text).toContain('السبب : Consultation');
    expect(email.html).toContain('dir="rtl"');
    expect(email.html).toContain('أكّد الحضور ديالي');
    expect(email.html).toContain('href="https://app.cura.test/rendez-vous/action?token=x"');
    // Aucune marque de direction invisible dans les dates.
    expect(email.text).not.toMatch(new RegExp(`[${String.fromCharCode(0x200e, 0x200f)}]`));
  });

  it('jour relatif en darija', () => {
    expect(relativeDayLabel(new Date('2030-01-20T07:00:00Z'), new Date('2030-01-19T22:30:00Z'), 'Europe/Paris', 'ar')).toBe('غدا');
    expect(relativeDayLabel(new Date('2030-01-20T07:00:00Z'), new Date('2030-01-19T23:30:00Z'), 'Europe/Paris', 'ar')).toBe('اليوم');
    expect(relativeDayLabel(new Date('2030-01-25T09:00:00Z'), new Date('2030-01-20T09:00:00Z'), 'Europe/Paris', 'ar')).toMatch(/^نهار /);
  });

  it('push : court, en darija, toujours sans le motif', () => {
    const content = buildReminderPush(
      { appointmentId: AID, kind: 'day_before', patientFirstName: 'Yasmine', doctorLastName: 'Alaoui', startsAt: base.startsAt, timezone: 'Europe/Paris', now: base.now, canConfirm: true },
      'ar',
    );
    expect(content).toMatchObject({ title: 'تذكير بالموعد', body: 'عندك موعد غدا على 10:00.' });
    expect(JSON.stringify(content)).not.toContain('Consultation');
  });
});

describe('contenu de la notification push', () => {
  const push = (over: Partial<Parameters<typeof buildReminderPush>[0]> = {}) =>
    buildReminderPush({
      appointmentId: AID,
      kind: 'day_before',
      patientFirstName: 'Yasmine',
      doctorLastName: 'Alaoui',
      startsAt: base.startsAt,
      timezone: 'Europe/Paris',
      now: base.now,
      canConfirm: true,
      ...over,
    });

  it('court et clair : prénom, jour relatif, heure locale, médecin', () => {
    expect(push()).toMatchObject({ title: 'Rappel de rendez-vous', body: 'Yasmine : demain à 10:00 avec Dr Alaoui', channelId: 'reminders' });
  });

  it('jamais le motif (affiché sur l’écran verrouillé) ; données minimales pour l’app', () => {
    const content = push();
    expect(JSON.stringify(content)).not.toContain('Consultation');
    expect(content.data).toEqual({ type: 'appointment_reminder', appointmentId: AID, kind: 'day_before', canConfirm: true });
  });

  it('couverture connue : la notification rappelle aussi la carte', () => {
    expect(push({ coverage: 'cnops' }).body).toBe('Yasmine : demain à 10:00 avec Dr Alaoui\nN’oubliez pas votre carte CNOPS et votre feuille de soins.');
    expect(push({ coverage: 'none' }).body).toBe('Yasmine : demain à 10:00 avec Dr Alaoui');
  });

  it('RDV déjà confirmé : catégorie sans bouton « Confirmer »', () => {
    expect(push({ canConfirm: false })).toMatchObject({ data: { canConfirm: false } });
    expect(push({ canConfirm: false })).not.toHaveProperty('categoryId');
    expect(push().categoryId).toBe('appointment_reminder');
  });
});

describe('jetons des liens d’action', () => {
  const tokens = new AppointmentActionTokens('a'.repeat(40));

  it('portent un RDV et une action, vérifiés sans état', () => {
    const token = tokens.sign(AID, 'cancel', new Date(Date.now() + 3_600_000));
    expect(tokens.verify(token)).toEqual({ ok: true, appointmentId: AID, action: 'cancel' });
  });

  it('expirés → « expired » ; falsifiés ou d’un autre secret → « invalid »', () => {
    expect(tokens.verify(tokens.sign(AID, 'confirm', new Date(Date.now() - 1000)))).toEqual({ ok: false, reason: 'expired' });
    const other = new AppointmentActionTokens('b'.repeat(40)).sign(AID, 'confirm', new Date(Date.now() + 3_600_000));
    expect(tokens.verify(other)).toEqual({ ok: false, reason: 'invalid' });
    expect(tokens.verify('not.a.token')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('un jeton de SESSION ne vaut jamais lien d’action (audience différente), même avec le même secret', () => {
    const session = new AccessTokenService({ secret: 'a'.repeat(40), issuer: 'cura-api', audience: 'cura-clients', ttlSeconds: 900 }).sign({
      sub: AID,
      role: 'patient',
      pid: AID,
      did: null,
    });
    expect(tokens.verify(session)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('délais de nouvel essai', () => {
  it('1, 2, 4, 8 min… plafonnés à 1 h', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([60_000, 120_000, 240_000, 480_000]);
    expect(retryDelayMs(20)).toBe(3_600_000);
  });
});

describe('notifications en darija : une phrase arabe qui se lit dans le bon ordre', () => {
  it('ni nom (patient, médecin) ni mot en lettres latines, pour chaque message du parcours de visite', () => {
    const input = {
      appointmentId: 'a',
      patientFirstName: 'Yasmine',
      doctorLastName: 'Alaoui',
      startsAt: new Date('2030-01-20T10:00:00Z'),
      timezone: 'Africa/Casablanca',
      minutes: 20,
      now: new Date('2030-01-20T09:00:00Z'),
    };
    for (const event of VISIT_EVENTS) {
      const { title, body } = buildVisitPush(event, input, 'ar');
      expect(`${title} ${body}`, event).not.toMatch(/[A-Za-z]/);
    }
    const reminder = buildReminderPush(
      { ...input, kind: 'day_before', now: new Date('2030-01-19T10:00:00Z'), canConfirm: true, coverage: 'cnss' } as never,
      'ar',
    );
    expect(`${reminder.title} ${reminder.body}`).not.toMatch(/[A-Za-z]/);
  });
});
