/**
 * Excuses pour le retard : une consultation dure 15 minutes de plus que prévu, les patients du jour qui
 * attendent (salle d'attente, rendez-vous des deux prochaines heures) sont prévenus une seule fois.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../../src/common/clock';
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

let now = new Date('2030-06-19T08:00:00Z');
const clock: Clock = { now: () => now };
const at = (iso: string) => {
  now = new Date(iso);
};

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let secretary: Session;
let doctor: Session;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  at('2030-06-19T08:00:00Z');
  await resetState(ctx);
  ctx.push.sent.length = 0;
  doctorId = await seedDoctor(ctx.c.pool, 'UTC');
  typeId = await seedAppointmentType(ctx.c.pool);
  secretary = await staffSession(ctx, 'secretary');
  doctor = await staffSession(ctx, 'doctor', doctorId);
});

const post = (url: string, s: Session, payload?: object) =>
  ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: as(s), ...(payload ? { payload } : {}) });

/** Un patient avec l'application, son téléphone enregistré, et son rendez-vous sur ce créneau. */
async function patientOn(slotId: string, firstName: string) {
  const s = await registerPatient(ctx.app, { firstName });
  await ctx.app.inject({ method: 'PUT', url: '/api/v1/me/push-tokens', headers: as(s), payload: { token: `ExponentPushToken[${firstName}-abcdefgh]`, platform: 'android' } });
  const res = await post('/appointments', s, { slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID() });
  if (res.statusCode !== 201) throw new Error(`réservation → ${res.statusCode} ${res.body}`);
  return res.json().id as string;
}

describe('excuses pour le retard', () => {
  it('consultation trop longue : la salle d’attente et les prochains rendez-vous du jour sont prévenus, une seule fois', async () => {
    // Créneaux de 20 minutes à partir de 09:00 ; un rendez-vous l'après-midi, trop loin pour être prévenu.
    const [s0900, s0920, , s1000] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T09:00:00Z'), 4)) as string[];
    const [s1400] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T14:00:00Z'), 1)) as string[];
    const omar = await patientOn(s0900!, 'Omar');
    const amina = await patientOn(s0920!, 'Amina');
    await patientOn(s1000!, 'Leila');
    await patientOn(s1400!, 'Sara');

    at('2030-06-20T08:55:00Z');
    expect((await post(`/appointments/${omar}/check-in`, secretary)).statusCode).toBe(200);
    expect((await post(`/appointments/${amina}/check-in`, secretary)).statusCode).toBe(200);
    at('2030-06-20T09:00:00Z');
    expect((await post(`/appointments/${omar}/start`, doctor)).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent.map((m) => m.title)).toEqual(['Le médecin vous appelle']));
    ctx.push.sent.length = 0;

    // 20 minutes prévues : rien avant 09:35.
    at('2030-06-20T09:34:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);
    at('2030-06-20T09:36:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(2);
    expect(ctx.push.sent.map((m) => m.to).sort()).toEqual(['ExponentPushToken[Amina-abcdefgh]', 'ExponentPushToken[Leila-abcdefgh]']);
    expect(ctx.push.sent.find((m) => m.to.includes('Amina'))).toEqual({
      to: 'ExponentPushToken[Amina-abcdefgh]',
      title: 'Merci pour votre patience',
      body: 'Amina, une consultation dure un peu plus longtemps que prévu chez Dr Alaoui. Merci beaucoup pour votre patience ; nous vous recevrons dès que possible.',
      data: { type: 'doctor_delayed', appointmentId: amina },
      channelId: 'reminders',
    });
    // Rien sur le patient en consultation.
    expect(JSON.stringify(ctx.push.sent)).not.toContain('Omar');

    // Pas deux fois pour la même consultation…
    at('2030-06-20T09:40:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);

    // … ni pour les mêmes patients si la consultation suivante déborde aussi.
    expect((await post(`/appointments/${omar}/complete`, doctor)).statusCode).toBe(200);
    expect((await post(`/appointments/${amina}/start`, doctor)).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(4)); // merci à Omar, appel d'Amina
    at('2030-06-20T10:17:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);
    expect(ctx.push.sent).toHaveLength(4);
  });

  it('médecin pas encore là : 15 minutes après l’heure du premier rendez-vous, ceux qui attendent sont prévenus', async () => {
    const [s0900, s0920] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T09:00:00Z'), 2)) as string[];
    const omar = await patientOn(s0900!, 'Omar');
    await patientOn(s0920!, 'Amina');
    at('2030-06-20T08:50:00Z');
    expect((await post(`/appointments/${omar}/check-in`, secretary)).statusCode).toBe(200);

    at('2030-06-20T09:14:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);
    at('2030-06-20T09:16:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(2);
    expect(ctx.push.sent.find((m) => m.to.includes('Omar'))).toMatchObject({
      title: 'Merci pour votre patience',
      body: 'Omar, Dr Alaoui a un peu de retard aujourd’hui. Merci beaucoup pour votre patience ; nous vous recevrons dès que possible.',
      data: { type: 'doctor_late' },
    });
    at('2030-06-20T09:30:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);
  });

  it('le médecin est déjà en consultation : pas de message « en retard »', async () => {
    const [s0900, s0920] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T09:00:00Z'), 2)) as string[];
    const omar = await patientOn(s0900!, 'Omar');
    const amina = await patientOn(s0920!, 'Amina');
    at('2030-06-20T08:50:00Z');
    await post(`/appointments/${omar}/check-in`, secretary);
    await post(`/appointments/${amina}/check-in`, secretary);
    at('2030-06-20T09:01:00Z');
    expect((await post(`/appointments/${omar}/start`, doctor)).statusCode).toBe(200);
    at('2030-06-20T09:36:00Z');
    expect((await post(`/appointments/${omar}/complete`, doctor)).statusCode).toBe(200);
    // Amina attend depuis 09:20 + 16 minutes, mais le médecin est bien là.
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);
  });
});

describe('retard annoncé par le cabinet', () => {
  const announce = (s: Session, minutes: number) => post(`/doctors/${doctorId}/delay-announcements`, s, { minutes });

  it('« environ 30 minutes » : patients du jour prévenus ; ceux sans l’application à appeler ; pas deux fois par erreur', async () => {
    const [s0900] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T09:00:00Z'), 1)) as string[];
    const [late] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T16:00:00Z'), 1)) as string[];
    const [tomorrow] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-21T09:00:00Z'), 1)) as string[];
    await patientOn(s0900!, 'Omar');
    await patientOn(tomorrow!, 'Sara');
    // Leila n'a pas l'application : un compte, mais aucun téléphone enregistré.
    const leila = await registerPatient(ctx.app, { firstName: 'Leila' });
    expect((await post('/appointments', leila, { slotId: late, appointmentTypeId: typeId, idempotencyKey: randomUUID() })).statusCode).toBe(201);

    at('2030-06-20T08:40:00Z');
    expect((await announce(leila, 30)).statusCode).toBe(403); // un patient ne peut pas annoncer
    expect((await announce(secretary, 7)).statusCode).toBe(400);
    const res = await announce(secretary, 30);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      minutes: 30,
      sentAt: '2030-06-20T08:40:00.000Z',
      notified: 1,
      toCall: [{ firstName: 'Leila', lastName: expect.any(String), phone: expect.anything(), startsAt: '2030-06-20T16:00:00.000Z', expectedAt: '2030-06-20T16:30:00.000Z' }],
    });
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(1));
    expect(ctx.push.sent[0]).toMatchObject({
      to: 'ExponentPushToken[Omar-abcdefgh]',
      title: 'Environ 30 minutes de retard',
      body: 'Omar, Dr Alaoui a environ 30 minutes de retard aujourd’hui : votre passage est prévu vers 09:30 au lieu de 09:00. Merci beaucoup pour votre patience et votre compréhension.',
    });

    // Double clic : refusé, rien de renvoyé.
    const again = await announce(secretary, 30);
    expect(again.statusCode).toBe(422);
    expect(again.json().code).toBe('DELAY_RECENTLY_ANNOUNCED');
    expect(ctx.push.sent).toHaveLength(1);

    // Affiché sur la file d'attente.
    const today = await ctx.app.inject({ method: 'GET', url: `/api/v1/doctors/${doctorId}/delay-announcements/today`, headers: as(secretary) });
    expect(today.json()).toEqual({ last: { minutes: 30, sentAt: '2030-06-20T08:40:00.000Z', notified: 1 } });

    // Déjà prévenu par le cabinet : pas de second message automatique.
    at('2030-06-20T09:20:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);

    // Retard rattrapé : l'annonce disparaît (tous les postes), sans nouveau message aux patients.
    const endDelay = (s: Session) => post(`/doctors/${doctorId}/delay-announcements/end`, s);
    expect((await endDelay(leila)).statusCode).toBe(403);
    expect((await endDelay(secretary)).statusCode).toBe(204);
    expect((await endDelay(secretary)).statusCode).toBe(204); // deux postes en même temps : sans erreur
    const after = await ctx.app.inject({ method: 'GET', url: `/api/v1/doctors/${doctorId}/delay-announcements/today`, headers: as(secretary) });
    expect(after.json()).toEqual({ last: null });
    expect(ctx.push.sent).toHaveLength(1);
    const { rows } = await ctx.c.pool.query(`SELECT ended_at, ended_by FROM delay_announcements WHERE doctor_id = $1`, [doctorId]);
    expect(rows).toEqual([{ ended_at: new Date('2030-06-20T09:20:00Z'), ended_by: expect.any(String) }]);
  });

  it('une nouvelle annonce remplace la précédente : la file affiche la dernière durée', async () => {
    const [s1000] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T10:00:00Z'), 1)) as string[];
    await patientOn(s1000!, 'Omar');
    at('2030-06-20T09:00:00Z');
    expect((await announce(secretary, 15)).statusCode).toBe(200);
    at('2030-06-20T09:30:00Z');
    expect((await announce(secretary, 45)).statusCode).toBe(200);
    const today = await ctx.app.inject({ method: 'GET', url: `/api/v1/doctors/${doctorId}/delay-announcements/today`, headers: as(secretary) });
    expect(today.json()).toEqual({ last: { minutes: 45, sentAt: '2030-06-20T09:30:00.000Z', notified: 1 } });
    // Rattrapé : rien ne réapparaît (l'ancienne annonce est close aussi).
    expect((await post(`/doctors/${doctorId}/delay-announcements/end`, secretary)).statusCode).toBe(204);
    const after = await ctx.app.inject({ method: 'GET', url: `/api/v1/doctors/${doctorId}/delay-announcements/today`, headers: as(secretary) });
    expect(after.json()).toEqual({ last: null });
  });

  it('« 5 minutes » : chaque patient reçoit sa propre heure décalée ; en salle d’attente, à partir de maintenant', async () => {
    const [s0900, s0920] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T09:00:00Z'), 2)) as string[];
    const omar = await patientOn(s0900!, 'Omar');
    await patientOn(s0920!, 'Amina');
    at('2030-06-20T08:50:00Z');
    expect((await post(`/appointments/${omar}/check-in`, secretary)).statusCode).toBe(200);

    at('2030-06-20T09:02:00Z');
    expect((await announce(secretary, 5)).statusCode).toBe(200);
    await vi.waitFor(() => expect(ctx.push.sent).toHaveLength(2));
    const body = (name: string) => ctx.push.sent.find((m) => m.to.includes(name))?.body;
    expect(body('Omar')).toContain('votre passage est prévu vers 09:07.');
    expect(body('Amina')).toContain('votre passage est prévu vers 09:25 au lieu de 09:20.');
  });
});
