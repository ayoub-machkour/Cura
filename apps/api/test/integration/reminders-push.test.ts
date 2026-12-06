/**
 * Rappels par notification push (en plus de l'email), tous les flux, horloge contrôlée.
 * RDV le 20 janvier 2030 à 10:00 (Paris) ; J-1 dû le 19 à 09:00 UTC.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { createReminderDispatcher } from '../../src/modules/reminders/create-dispatcher';
import { RECEIPT_DELAY_MS, type ReminderDispatcher } from '../../src/modules/reminders/reminder-dispatcher';
import {
  as,
  createTestContext,
  registerPatient,
  resetState,
  seedAppointmentType,
  seedDoctor,
  seedSlots,
  type Session,
  staffSession,
  type TestContext,
} from './helpers';

const START = new Date('2030-01-20T09:00:00Z');
const DAY_BEFORE = new Date('2030-01-19T09:00:00Z');
const TWO_HOURS_BEFORE = new Date('2030-01-20T07:00:00Z');
let current = new Date('2030-01-15T08:00:00Z');
const clock: Clock = { now: () => current };
const at = (d: Date) => {
  current = new Date(d);
};

let ctx: TestContext;
let dispatcher: ReminderDispatcher;
let doctorId: string;
let typeId: string;
let slotId: string;
let secretary: Session;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
  dispatcher = createReminderDispatcher(ctx.c);
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  at(new Date('2030-01-15T08:00:00Z'));
  await resetState(ctx);
  for (const list of [ctx.email.sent, ctx.push.sent]) list.length = 0;
  ctx.email.failNext = 0;
  ctx.email.rejected.clear();
  ctx.push.failNext = 0;
  ctx.push.unregistered.clear();
  ctx.push.receipts.clear();
  doctorId = await seedDoctor(ctx.c.pool, 'Europe/Paris');
  typeId = await seedAppointmentType(ctx.c.pool);
  [slotId] = (await seedSlots(ctx.c.pool, doctorId, START, 1)) as [string];
  secretary = await staffSession(ctx, 'secretary');
});

const device = (n: number | string) => `ExponentPushToken[phone-${n}-abcdefgh]`;
const registerDevice = (s: Session, token: string) =>
  ctx.app.inject({ method: 'PUT', url: '/api/v1/me/push-tokens', headers: as(s), payload: { token, platform: 'ios' } });

async function book(s: Session, patientId?: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/appointments',
    headers: as(s),
    payload: { slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID(), ...(patientId ? { patientId } : {}) },
  });
  if (res.statusCode !== 201) throw new Error(`réservation → ${res.statusCode} ${res.body}`);
  return res.json().id;
}
const reminders = async (id: string) =>
  (await ctx.app.inject({ method: 'GET', url: `/api/v1/appointments/${id}/reminders`, headers: as(secretary) })).json().data as Record<string, unknown>[];
const devices = async (s: Session) => (await ctx.app.inject({ method: 'GET', url: '/api/v1/me/push-tokens', headers: as(s) })).json().data as unknown[];

describe('rappel par notification push', () => {
  it('le patient reçoit l’email ET la notification sur son téléphone (sans le motif)', async () => {
    const patient = await registerPatient(ctx.app, { firstName: 'Amina' });
    await registerDevice(patient, device(1));
    // Saisi par le cabinet : le patient a un bouton « Confirmer » sur la notification.
    const id = await book(secretary, patient.user.patientId!);
    at(DAY_BEFORE);
    await dispatcher.tick();

    expect(ctx.email.sent).toHaveLength(1);
    expect(ctx.push.sent).toHaveLength(1);
    expect(ctx.push.sent[0]).toMatchObject({
      to: device(1),
      title: 'Rappel de rendez-vous',
      body: 'Amina : demain à 10:00 avec Dr Alaoui',
      categoryId: 'appointment_reminder',
      data: { type: 'appointment_reminder', appointmentId: id, kind: 'day_before', canConfirm: true },
    });
    expect(JSON.stringify(ctx.push.sent[0])).not.toContain('Consultation');
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', emailRecipients: 1, pushRecipients: 1 });
  });

  it('chacun dans SA langue : le patient en darija (choisie dans l’app), le papa en français', async () => {
    const papa = await registerPatient(ctx.app);
    const patient = await registerPatient(ctx.app, { firstName: 'Amina' });
    const setLocale = await ctx.app.inject({ method: 'PUT', url: '/api/v1/me/locale', headers: as(patient), payload: { locale: 'ar' } });
    expect(setLocale.statusCode).toBe(204);
    expect(
      (await ctx.app.inject({ method: 'PUT', url: '/api/v1/me/locale', headers: as(patient), payload: { locale: 'en' } })).statusCode,
    ).toBe(400);
    await registerDevice(patient, device('amina'));
    await registerDevice(papa, device('papa'));
    // Le cabinet rattache le papa au dossier d'Amina : il reçoit aussi les rappels.
    const link = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patient.user.patientId!}/guardians`,
      headers: as(secretary),
      payload: { email: papa.user.email, relationship: 'child' },
    });
    expect(link.statusCode).toBeLessThan(300);
    await book(secretary, patient.user.patientId!);
    at(DAY_BEFORE);
    await dispatcher.tick();

    const byDevice = Object.fromEntries(ctx.push.sent.map((m) => [m.to, m]));
    expect(byDevice[device('amina')]).toMatchObject({ title: 'تذكير بالموعد', body: 'Amina: غدا على 10:00 مع الدكتور Alaoui' });
    const amina = ctx.email.sent.find((m) => m.to === patient.user.email);
    expect(amina?.subject).toBe('تذكير: الموعد ديال Amina غدا على 10:00 مع الدكتور Alaoui');
    expect(amina?.html).toContain('dir="rtl"');
    // Les liens ouvrent la page d'action dans la langue de chacun.
    expect(amina?.html).toMatch(/rendez-vous\/action\?token=[^"]+&amp;lang=ar"|rendez-vous\/action\?token=[^"]+&lang=ar"/);
    expect(ctx.email.sent.find((m) => m.to === papa.user.email)?.html).toMatch(/lang=fr"/);
    expect(byDevice[device('papa')]).toMatchObject({ title: 'Rappel de rendez-vous', body: 'Amina : demain à 10:00 avec Dr Alaoui' });
    expect(ctx.email.sent.find((m) => m.to === papa.user.email)?.subject).toBe('Rappel : rendez-vous de Amina demain à 10:00 avec Dr Alaoui');
  });

  it('plusieurs téléphones (patient + papa qui gère le dossier) : tous notifiés', async () => {
    const papa = await registerPatient(ctx.app);
    const child = (
      await ctx.app.inject({ method: 'POST', url: '/api/v1/me/family', headers: as(papa), payload: { firstName: 'Yasmine', lastName: 'Amrani', birthDate: '2016-05-10', relationship: 'child' } })
    ).json().patient.id;
    await registerDevice(papa, device('papa-phone'));
    await registerDevice(papa, device('papa-tablet'));
    await book(papa, child);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.push.sent.map((m) => m.to).sort()).toEqual([device('papa-phone'), device('papa-tablet')].sort());
    expect(ctx.push.sent[0]!.body).toContain('Yasmine');
  });

  it('RDV confirmé : la notification H-2 n’a plus de bouton « Confirmer »', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    const id = await book(secretary, patient.user.patientId!);
    at(new Date('2030-01-19T20:00:00Z'));
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/confirm`, headers: as(patient) });
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    expect(ctx.push.sent.at(-1)).toMatchObject({ data: { canConfirm: false, kind: 'two_hours_before' } });
    expect(ctx.push.sent.at(-1)).not.toHaveProperty('categoryId');
  });

  it('compte désactivé : ses appareils ne reçoivent plus rien', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    await book(patient);
    await ctx.c.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [patient.user.id]);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.push.sent).toHaveLength(0);
  });
});

describe('appareils désinstallés', () => {
  it('signalé dès l’envoi (DeviceNotRegistered) : appareil désactivé, plus jamais sollicité', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device('old'));
    await registerDevice(patient, device('new'));
    await book(patient);
    ctx.push.unregistered.add(device('old'));
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect(ctx.push.sent.map((m) => m.to)).toEqual([device('new')]);
    expect(await devices(patient)).toHaveLength(1);

    ctx.push.unregistered.clear();
    at(TWO_HOURS_BEFORE);
    await dispatcher.tick();
    expect(ctx.push.sent.filter((m) => m.to === device('old'))).toHaveLength(0);
  });

  it('signalé dans l’accusé de réception, vérifié 15 min après l’envoi seulement', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    await book(patient);
    at(DAY_BEFORE);
    await dispatcher.tick();
    const { rows } = await ctx.c.pool.query(`SELECT ticket_id FROM push_receipts_pending`);
    expect(rows).toHaveLength(1);
    ctx.push.receipts.set(rows[0].ticket_id, { ok: false, error: 'gone', deviceNotRegistered: true });

    at(new Date(DAY_BEFORE.getTime() + RECEIPT_DELAY_MS - 60_000)); // trop tôt
    await dispatcher.tick();
    expect(await devices(patient)).toHaveLength(1);

    at(new Date(DAY_BEFORE.getTime() + RECEIPT_DELAY_MS + 60_000));
    await dispatcher.tick();
    expect(await devices(patient)).toHaveLength(0);
    expect((await ctx.c.pool.query(`SELECT count(*)::int AS n FROM push_receipts_pending`)).rows[0].n).toBe(0);
  });

  it('accusé « ok » : rien n’est désactivé ; accusé jamais disponible : oublié après 24 h', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    await book(patient);
    at(DAY_BEFORE);
    await dispatcher.tick();
    at(new Date(DAY_BEFORE.getTime() + RECEIPT_DELAY_MS + 60_000));
    await dispatcher.tick(); // pas d'accusé disponible : conservé
    expect((await ctx.c.pool.query(`SELECT count(*)::int AS n FROM push_receipts_pending`)).rows[0].n).toBe(1);
    at(new Date(DAY_BEFORE.getTime() + 25 * 3_600_000));
    await dispatcher.tick();
    expect((await ctx.c.pool.query(`SELECT count(*)::int AS n FROM push_receipts_pending`)).rows[0].n).toBe(0);
    expect(await devices(patient)).toHaveLength(1);
  });
});

describe('résilience multi-canal', () => {
  it('Expo indisponible mais email envoyé : rappel considéré envoyé, pas de doublon d’email', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    const id = await book(patient);
    ctx.push.failNext = 1;
    at(DAY_BEFORE);
    await dispatcher.tick();
    await dispatcher.tick();
    expect(ctx.email.sent).toHaveLength(1);
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', emailRecipients: 1, pushRecipients: 0 });
  });

  it('email refusé mais notification reçue : rappel envoyé par push seulement', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    const id = await book(patient);
    ctx.email.rejected.add(patient.user.email);
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', emailRecipients: 0, pushRecipients: 1 });
  });

  it('les deux canaux en panne : nouvel essai plus tard', async () => {
    const patient = await registerPatient(ctx.app);
    await registerDevice(patient, device(1));
    const id = await book(patient);
    ctx.email.failNext = 1;
    ctx.push.failNext = 1;
    at(DAY_BEFORE);
    await dispatcher.tick();
    expect((await reminders(id))[0]).toMatchObject({ status: 'pending', attempts: 1 });
    at(new Date(DAY_BEFORE.getTime() + 60_000));
    await dispatcher.tick();
    expect((await reminders(id))[0]).toMatchObject({ status: 'sent', emailRecipients: 1, pushRecipients: 1 });
  });
});

describe('parcours de visite : « le médecin vous appelle », puis merci', () => {
  it('le médecin appelle le patient : son téléphone est prévenu (information seule) ; un échec d’envoi ne bloque pas l’appel', async () => {
    const patient = await registerPatient(ctx.app, { firstName: 'Amina' });
    await registerDevice(patient, device(1));
    const id = await book(secretary, patient.user.patientId!);
    const doctor = await staffSession(ctx, 'doctor', doctorId);
    at(new Date(START.getTime() - 10 * 60_000));
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/check-in`, headers: as(secretary) })).statusCode).toBe(200);
    expect(ctx.push.sent).toEqual([]); // l'arrivée ne notifie pas

    ctx.push.failNext = 1; // service de notifications en panne : l'appel passe quand même
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/start`, headers: as(doctor) })).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.failNext).toBe(0));
    expect(ctx.push.sent).toEqual([]);

    // Une autre visite, service rétabli.
    // Fin de visite : remerciement et bon rétablissement.
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/complete`, headers: as(doctor) })).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(1));
    expect(ctx.push.sent[0]).toEqual({
      to: device(1),
      title: 'Merci pour votre confiance',
      body: 'Amina, merci d’avoir consulté Dr Alaoui. Nous vous souhaitons un bon rétablissement.',
      data: { type: 'visit_completed', appointmentId: id },
      channelId: 'reminders',
    });
    ctx.push.sent.length = 0;

    const walkIn = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/walk-ins',
      headers: as(secretary),
      payload: { doctorId, patientId: patient.user.patientId, appointmentTypeId: typeId },
    });
    expect(walkIn.statusCode).toBe(201);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${walkIn.json().id}/start`, headers: as(doctor) })).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(1));
    expect(ctx.push.sent[0]).toEqual({
      to: device(1),
      title: 'Le médecin vous appelle',
      body: 'Amina : c’est votre tour, Dr Alaoui vous attend.',
      data: { type: 'appointment_called', appointmentId: walkIn.json().id },
      channelId: 'reminders',
    });
  });
});

describe('push désactivé (PUSH_ENABLED=false)', () => {
  it('seul l’email part ; les appareils ne sont pas sollicités', async () => {
    const noPush = await createTestContext({ PUSH_ENABLED: 'false' }, { clock });
    try {
      const patient = await registerPatient(noPush.app);
      await noPush.app.inject({ method: 'PUT', url: '/api/v1/me/push-tokens', headers: as(patient), payload: { token: device(1), platform: 'ios' } });
      const res = await noPush.app.inject({
        method: 'POST',
        url: '/api/v1/appointments',
        headers: as(patient),
        payload: { slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID() },
      });
      expect(res.statusCode).toBe(201);
      at(DAY_BEFORE);
      await createReminderDispatcher(noPush.c).tick();
      expect(noPush.email.sent).toHaveLength(1);
      expect(noPush.push.sent).toHaveLength(0);
    } finally {
      await noPush.close();
    }
  });
});

describe('un mot bienveillant après une annulation ou une absence', () => {
  it('annulé par le patient : bonne santé ; par le cabinet : excuses ; absent : « nous espérons que tout va bien » (en darija pour un compte en darija)', async () => {
    const patient = await registerPatient(ctx.app, { firstName: 'Amina' });
    await registerDevice(patient, device(1));
    const [, s2, s3] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-01-21T09:00:00Z'), 3)) as string[];
    const bookOn = async (s: Session, slot: string) => {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/appointments',
        headers: as(s),
        payload: { slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID(), ...(s === secretary ? { patientId: patient.user.patientId } : {}) },
      });
      expect(res.statusCode).toBe(201);
      return res.json().id as string;
    };
    const cancel = (s: Session, id: string) =>
      ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(s), payload: {} });

    // Le patient annule lui-même.
    const own = await bookOn(patient, slotId);
    expect((await cancel(patient, own)).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(1));
    expect(ctx.push.sent[0]).toMatchObject({
      title: 'Rendez-vous annulé',
      body: 'Amina, votre rendez-vous du dimanche 20 janvier à 10:00 chez Dr Alaoui est bien annulé. Prenez soin de vous ; nous restons là si besoin.',
      data: { type: 'appointment_cancelled', appointmentId: own },
    });

    // Le cabinet annule : excuses.
    const byCabinet = await bookOn(secretary, s2!);
    expect((await cancel(secretary, byCabinet)).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(2));
    expect(ctx.push.sent[1]).toMatchObject({
      title: 'Rendez-vous annulé par le cabinet',
      body: expect.stringMatching(/^Amina, le cabinet du Dr Alaoui a dû annuler votre rendez-vous du lundi 21 janvier à 10:20\. Toutes nos excuses\./),
    });

    // Absent, compte en darija.
    expect((await ctx.app.inject({ method: 'PUT', url: '/api/v1/me/locale', headers: as(patient), payload: { locale: 'ar' } })).statusCode).toBeLessThan(300);
    const missed = await bookOn(secretary, s3!);
    at(new Date('2030-01-21T10:00:00Z'));
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${missed}/no-show`, headers: as(secretary) })).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(3));
    expect(ctx.push.sent[2]).toMatchObject({
      title: 'ماشفناكش',
      body: expect.stringMatching(/^Amina، ماشفناكش فالموعد ديالك ديال نهار .+ مع 10:40 عند الدكتور Alaoui\. نتمناو تكون لاباس\./),
      data: { type: 'visit_missed', appointmentId: missed },
    });
  });
});
