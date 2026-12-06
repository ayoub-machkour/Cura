/**
 * Liste d'attente : inscription, proposition d'une place libérée au premier inscrit (réservée pour lui,
 * cachée aux autres, push sur son téléphone), passage au suivant à l'échéance, réservation.
 */
import { randomUUID } from 'node:crypto';
import { WAITLIST_OFFER_MINUTES } from '@cura/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

const START = new Date('2030-06-20T08:00:00Z');
let now = START;
const clock: Clock = { now: () => now };

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let morning: string; // 21 juin 09:00 UTC
let afternoon: string; // 21 juin 14:00 UTC
let amina: Session;
let brahim: Session;
let chama: Session;
let secretary: Session;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
});
afterAll(async () => ctx.close());

beforeEach(async () => {
  now = START;
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool, 'UTC');
  typeId = await seedAppointmentType(ctx.c.pool);
  [morning] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-21T09:00:00Z'), 1)) as [string];
  [afternoon] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-21T14:00:00Z'), 1)) as [string];
  [amina, brahim, chama, secretary] = await Promise.all([
    registerPatient(ctx.app, { firstName: 'Amina' }),
    registerPatient(ctx.app, { firstName: 'Brahim', phone: '+212600000002' }),
    registerPatient(ctx.app, { firstName: 'Chama', phone: '+212600000003' }),
    staffSession(ctx, 'secretary'),
  ]);
  ctx.push.sent.length = 0;
});

const join = (s: Session, body: Record<string, unknown> = {}) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/waitlist', headers: as(s), payload: { doctorId, fromDate: '2030-06-21', toDate: '2030-06-22', ...body } });
const mine = async (s: Session) => (await ctx.app.inject({ method: 'GET', url: '/api/v1/waitlist/mine', headers: as(s) })).json().data;
const book = (s: Session, slotId: string) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(s), payload: { slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
const cancel = (s: Session, id: string) => ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${id}/cancel`, headers: as(s), payload: {} });
const visibleSlots = async (s: Session) =>
  (
    await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/doctors/${doctorId}/slots?from=2030-06-21T00:00:00Z&to=2030-06-22T00:00:00Z`,
      headers: as(s),
    })
  )
    .json()
    .data.map((x: { id: string }) => x.id);

describe('liste d’attente', () => {
  it('place libérée : proposée au premier inscrit, réservée pour lui, puis au suivant, puis réservée', async () => {
    const taken = (await book(amina, morning)).json().id;
    // Le matin seulement : le créneau de l'après-midi, libre, ne les concerne pas.
    expect((await join(brahim, { dayPeriod: 'morning' })).statusCode).toBe(201);
    now = new Date(START.getTime() + 60_000);
    const second = await join(chama, { dayPeriod: 'morning' });
    expect(second.json()).toMatchObject({ position: 2, addedByPatient: true, offer: null });
    await ctx.app.inject({ method: 'PUT', url: '/api/v1/me/push-tokens', headers: as(brahim), payload: { token: 'ExponentPushToken[brahim-phone-1]', platform: 'android' } });

    // Amina annule : Brahim, premier inscrit, est prévenu ; la place lui est réservée.
    expect((await cancel(amina, taken)).statusCode).toBe(200);
    const [entry] = await mine(brahim);
    expect(entry.offer).toMatchObject({ slotId: morning, expiresAt: new Date(now.getTime() + WAITLIST_OFFER_MINUTES * 60_000).toISOString() });
    expect(ctx.push.sent).toEqual([
      expect.objectContaining({ to: 'ExponentPushToken[brahim-phone-1]', title: 'Une place s’est libérée', data: expect.objectContaining({ type: 'waitlist_offer', slotId: morning }) }),
    ]);
    const notifications = (await ctx.app.inject({ method: 'GET', url: '/api/v1/notifications', headers: as(brahim) })).json().data;
    expect(notifications[0]).toMatchObject({ kind: 'waitlist_offer' });

    // Les autres patients ne la voient plus et ne peuvent pas la prendre ; Brahim la voit.
    expect(await visibleSlots(chama)).not.toContain(morning);
    expect(await visibleSlots(brahim)).toContain(morning);
    expect((await book(chama, morning)).statusCode).toBe(409);

    // Brahim ne la prend pas à temps : elle passe à Chama.
    now = new Date(now.getTime() + (WAITLIST_OFFER_MINUTES + 1) * 60_000);
    expect(await ctx.c.services.waitlist.sweep()).toBe(1);
    expect((await mine(brahim))[0].offer).toBeNull();
    expect((await mine(chama))[0].offer).toMatchObject({ slotId: morning });

    // Chama réserve : son inscription est satisfaite.
    expect((await book(chama, morning)).statusCode).toBe(201);
    expect(await mine(chama)).toEqual([]);
    expect(await ctx.c.services.waitlist.sweep()).toBe(0);
  });

  it('créneau déjà libre qui correspond : proposé dès l’inscription, puis pas de nouvelle notification avant 2 heures', async () => {
    await ctx.app.inject({ method: 'PUT', url: '/api/v1/me/push-tokens', headers: as(brahim), payload: { token: 'ExponentPushToken[brahim-phone-1]', platform: 'android' } });
    const joined = await join(brahim, { dayPeriod: 'afternoon' });
    expect(joined.statusCode).toBe(201);
    expect(joined.json().offer).toMatchObject({ slotId: afternoon });
    expect(ctx.push.sent).toEqual([expect.objectContaining({ title: 'Une place s’est libérée', data: expect.objectContaining({ slotId: afternoon }) })]);

    // Il ne la prend pas ; un autre créneau de l'après-midi s'ouvre : rien pendant 2 heures.
    const [later] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-22T15:00:00Z'), 1)) as [string];
    now = new Date(START.getTime() + (WAITLIST_OFFER_MINUTES + 1) * 60_000);
    expect(await ctx.c.services.waitlist.sweep()).toBe(0);
    expect((await mine(brahim))[0].offer).toBeNull();
    now = new Date(START.getTime() + 121 * 60_000);
    expect(await ctx.c.services.waitlist.sweep()).toBe(1);
    expect((await mine(brahim))[0].offer).toMatchObject({ slotId: later });
    expect(ctx.push.sent).toHaveLength(2);
  });

  it('respecte le moment de la journée et ne propose pas plus tard qu’un rendez-vous déjà pris', async () => {
    const [later] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-22T10:00:00Z'), 1)) as [string];
    const a = (await book(amina, morning)).json().id;
    const b = (await book(amina, afternoon)).json().id;
    await join(brahim, { dayPeriod: 'afternoon' });
    // Chama a déjà un rendez-vous, mais plus tard (le 22) : une place plus tôt l'intéresse.
    await book(chama, later);
    await join(chama, { dayPeriod: 'any' });

    await cancel(amina, a); // matin : Brahim veut l'après-midi ; Chama est prévenue
    expect((await mine(brahim))[0].offer).toBeNull();
    expect((await mine(chama))[0].offer).toMatchObject({ slotId: morning });
    await cancel(amina, b); // après-midi : pour Brahim
    expect((await mine(brahim))[0].offer).toMatchObject({ slotId: afternoon });
  });

  it('pas de proposition trop près de l’heure du créneau', async () => {
    const a = (await book(amina, morning)).json().id;
    await join(brahim);
    now = new Date('2030-06-21T07:58:00Z'); // 62 min avant : délai de prévenance (60 min) presque atteint
    await cancel(amina, a);
    expect((await mine(brahim))[0].offer).toBeNull();
  });

  it('cabinet : inscrit un patient, voit la file dans l’ordre ; doublon 409, date passée 400, droits', async () => {
    const brahimId = brahim.user.patientId!;
    const res = await join(secretary, { patientId: brahimId, dayPeriod: 'morning' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ addedByPatient: false, position: 1, patientFirstName: 'Brahim' });
    expect((await join(brahim)).json().code).toBe('ALREADY_ON_WAITLIST');
    expect((await join(secretary, {})).json().code).toBe('PATIENT_REQUIRED');
    expect((await join(chama, { fromDate: '2030-06-19' })).json().code).toBe('PAST_DATE');
    expect((await join(chama, { toDate: '2030-12-31' })).statusCode).toBe(400);
    expect((await join(chama, { patientId: brahimId })).statusCode).toBe(403);
    const otherDoctor = await seedDoctor(ctx.c.pool, 'UTC');
    const foreign = (
      await ctx.c.pool.query<{ id: string }>(
        `INSERT INTO appointment_types (code, label, duration_minutes, color_hex, doctor_id) VALUES ('AUTRE', 'Autre', 20, '#2563EB', $1) RETURNING id`,
        [otherDoctor],
      )
    ).rows[0]!.id;
    expect((await join(chama, { appointmentTypeId: foreign })).json().code).toBe('TYPE_NOT_OFFERED');
    expect((await join(chama, { appointmentTypeId: typeId })).json()).toMatchObject({ appointmentTypeId: typeId });

    const list = await ctx.app.inject({ method: 'GET', url: `/api/v1/waitlist?doctorId=${doctorId}`, headers: as(secretary) });
    expect(list.json().data.map((e: { patientFirstName: string; position: number }) => [e.patientFirstName, e.position])).toEqual([
      ['Brahim', 1],
      ['Chama', 2],
    ]);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/waitlist?doctorId=${doctorId}`, headers: as(chama) })).statusCode).toBe(403);

    // Retrait : par le patient lui-même ; un autre patient reçoit 404.
    const entryId = list.json().data[0].id;
    expect((await ctx.app.inject({ method: 'DELETE', url: `/api/v1/waitlist/${entryId}`, headers: as(chama) })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/api/v1/waitlist/${entryId}`, headers: as(brahim) })).statusCode).toBe(204);
    expect(await mine(brahim)).toEqual([]);
  });

  it('retrait pendant une proposition : la place passe aussitôt au suivant', async () => {
    const a = (await book(amina, morning)).json().id;
    await join(brahim);
    now = new Date(START.getTime() + 60_000);
    await join(chama);
    await cancel(amina, a);
    const [entry] = await mine(brahim);
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/waitlist/${entry.id}`, headers: as(brahim) });
    expect((await mine(chama))[0].offer).toMatchObject({ slotId: morning });
  });

  it('plage terminée : l’inscription expire', async () => {
    await join(brahim);
    now = new Date('2030-06-23T01:00:00Z');
    await ctx.c.services.waitlist.sweep();
    expect(await mine(brahim)).toEqual([]);
  });
});
