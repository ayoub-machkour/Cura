/**
 * Jours de fermeture : jours fériés marocains (fermés par défaut, le cabinet peut travailler) et congés
 * du médecin. Un jour fermé n'a aucun créneau proposé ; les rendez-vous déjà pris sont listés, puis
 * annulés sur demande (le patient reçoit des excuses).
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

const now = new Date('2030-06-19T08:00:00Z');
const clock: Clock = { now: () => now };

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let secretary: Session;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ctx.push.sent.length = 0;
  doctorId = await seedDoctor(ctx.c.pool, 'UTC');
  typeId = await seedAppointmentType(ctx.c.pool);
  secretary = await staffSession(ctx, 'secretary');
});

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, s: Session, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: as(s), ...(payload ? { payload } : {}) });

const generate = (from: string, to: string) =>
  call('POST', `/doctors/${doctorId}/slots/generate`, secretary, {
    from,
    to,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    ranges: [{ start: '09:00', end: '10:00' }],
    slotMinutes: 30,
  });

const freeSlotsOn = async (day: string) => {
  const res = await call('GET', `/doctors/${doctorId}/slots?from=${day}T00:00:00Z&to=${day}T23:59:59Z&limit=50`, secretary);
  expect(res.statusCode).toBe(200);
  return (res.json().data as unknown[]).length;
};

describe('jours fériés', () => {
  it('fermés par défaut : aucun créneau créé ; le cabinet peut choisir de travailler, puis refermer', async () => {
    // 30 juillet : Fête du Trône.
    let res = await generate('2030-07-29', '2030-07-31');
    expect(res.statusCode).toBe(201);
    expect(res.json().created).toBe(4);
    expect(res.json().closedDays).toEqual(['2030-07-30']);
    expect(await freeSlotsOn('2030-07-30')).toBe(0);

    const overview = (await call('GET', `/doctors/${doctorId}/closures`, secretary)).json();
    expect(overview.holidays.find((h: { date: string }) => h.date === '2030-07-30')).toEqual({
      date: '2030-07-30',
      key: 'throne_day',
      estimated: false,
      open: false,
      appointments: [],
    });

    res = await call('PUT', `/doctors/${doctorId}/holidays/2030-07-30`, secretary, { open: true });
    expect(res.json()).toEqual({ removedSlots: 0 });
    expect((await generate('2030-07-29', '2030-07-31')).json().created).toBe(2);
    expect(await freeSlotsOn('2030-07-30')).toBe(2);

    res = await call('PUT', `/doctors/${doctorId}/holidays/2030-07-30`, secretary, { open: false });
    expect(res.json()).toEqual({ removedSlots: 2 });
    expect(await freeSlotsOn('2030-07-30')).toBe(0);
  });

  it('refuse un jour qui n’est pas férié', async () => {
    const res = await call('PUT', `/doctors/${doctorId}/holidays/2030-07-29`, secretary, { open: true });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('NOT_A_HOLIDAY');
  });
});

describe('congés et absences', () => {
  it('retire les créneaux libres, liste les rendez-vous pris, les annule avec des excuses au patient', async () => {
    const [s0900, s0930] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-24T09:00:00Z'), 3, 30)) as string[];
    const omar = await registerPatient(ctx.app, { firstName: 'Omar' });
    await call('PUT', '/me/push-tokens', omar, { token: 'ExponentPushToken[Omar-abcdefgh]', platform: 'android' });
    const booked = await call('POST', '/appointments', omar, { slotId: s0900, appointmentTypeId: typeId, idempotencyKey: randomUUID() });
    expect(booked.statusCode).toBe(201);
    const appointmentId = booked.json().id as string;

    let res = await call('POST', `/doctors/${doctorId}/closures`, secretary, { from: '2030-06-24', to: '2030-06-25', reason: 'leave', note: 'Congrès' });
    expect(res.statusCode).toBe(201);
    const created = res.json();
    expect(created.removedSlots).toBe(2);
    expect(created.closure).toMatchObject({ from: '2030-06-24', to: '2030-06-25', reason: 'leave', note: 'Congrès' });
    expect(created.closure.appointments).toEqual([
      { appointmentId, startsAt: '2030-06-24T09:00:00.000Z', patientFirstName: 'Omar', patientLastName: expect.any(String) },
    ]);
    expect(await freeSlotsOn('2030-06-24')).toBe(0);

    // Un créneau resté là (ou ajouté à la main) ne peut pas être réservé ce jour-là.
    expect(s0930).toBeDefined();
    const [late] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-24T15:00:00Z'), 1, 30)) as string[];
    res = await call('POST', '/appointments', omar, { slotId: late, appointmentTypeId: typeId, idempotencyKey: randomUUID() });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('PRACTICE_CLOSED');

    // La génération d'horaires saute la période.
    expect((await generate('2030-06-23', '2030-06-26')).json().created).toBe(4);

    res = await call('POST', `/doctors/${doctorId}/closures/cancel-appointments`, secretary, { from: '2030-06-24', to: '2030-06-25' });
    expect(res.json()).toEqual({ cancelled: 1 });
    await vi.waitFor(() =>
      expect(ctx.push.sent).toEqual([expect.objectContaining({ to: 'ExponentPushToken[Omar-abcdefgh]', title: 'Rendez-vous annulé par le cabinet' })]),
    );
    // La place libérée n'est pas proposée : le jour est fermé.
    expect(await freeSlotsOn('2030-06-24')).toBe(0);
    const { rows } = await ctx.c.pool.query(`SELECT 1 FROM slots WHERE doctor_id = $1 AND starts_at::date = '2030-06-24' AND starts_at < '2030-06-24T12:00:00Z'`, [doctorId]);
    expect(rows).toHaveLength(0);

    const overview = (await call('GET', `/doctors/${doctorId}/closures`, secretary)).json();
    expect(overview.closures).toHaveLength(1);
    expect(overview.closures[0].appointments).toEqual([]);

    res = await call('DELETE', `/doctors/${doctorId}/closures/${created.closure.id}`, secretary);
    expect(res.statusCode).toBe(204);
    expect((await call('GET', `/doctors/${doctorId}/closures`, secretary)).json().closures).toEqual([]);
  });

  it('refuse une période passée, et un patient ne peut rien modifier', async () => {
    let res = await call('POST', `/doctors/${doctorId}/closures`, secretary, { from: '2030-06-10', to: '2030-06-12', reason: 'leave' });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('CLOSURE_IN_PAST');

    const patient = await registerPatient(ctx.app);
    res = await call('POST', `/doctors/${doctorId}/closures`, patient, { from: '2030-07-01', to: '2030-07-02', reason: 'leave' });
    expect(res.statusCode).toBe(403);
    expect((await call('GET', `/doctors/${doctorId}/closures`, patient)).statusCode).toBe(403);
  });
});
