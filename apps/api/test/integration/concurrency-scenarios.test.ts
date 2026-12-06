/**
 * Scénarios réels qui arrivent AU MÊME INSTANT (requêtes HTTP lancées en parallèle). Pour chacun :
 * aucune erreur serveur, seulement des refus attendus et expliqués, et les règles tiennent en base.
 *
 *  1. Un patient annule pendant que deux autres se jettent sur sa place (avec un inscrit en attente).
 *  2. Le cabinet pose un congé pendant que vingt patients réservent ce jour-là.
 *  3. Le cabinet décide de travailler un jour férié, puis le referme, pendant des réservations.
 *  4. Deux secrétaires annoncent le même retard au même moment ; balayages automatiques en parallèle.
 *  5. File d'attente : double « arrivée », trois « appeler » à la fois, annuler et appeler ensemble.
 *  6. Même réservation envoyée deux fois (deux téléphones, réseau qui rejoue).
 *  7. Nouveaux horaires appliqués pendant que des patients réservent sur la période.
 *  8. Liste d'attente : retraits, annulations et balayages simultanés.
 */
import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../../src/common/clock';
import {
  as,
  createTestContext,
  registerPatient,
  resetState,
  seedAppointmentType,
  seedDoctor,
  seedPatients,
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
let secretary2: Session;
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
  [secretary, secretary2, doctor] = await Promise.all([staffSession(ctx, 'secretary'), staffSession(ctx, 'secretary'), staffSession(ctx, 'doctor', doctorId)]);
});

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, s: Session, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: as(s), ...(payload ? { payload } : {}) });
const bookAs = (s: Session, slotId: string, key = randomUUID()) => call('POST', '/appointments', s, { slotId, appointmentTypeId: typeId, idempotencyKey: key });
const deskBook = (patientId: string, slotId: string) => call('POST', '/appointments', secretary, { patientId, slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID() });
const statuses = (rs: LightMyRequestResponse[]) => rs.map((r) => r.statusCode).sort();

/** Aucune erreur serveur, et seulement des statuts attendus. */
function expectOnly(rs: LightMyRequestResponse[], allowed: number[]) {
  for (const r of rs) {
    expect(r.statusCode, r.body).toBeLessThan(500);
    expect(allowed, `${r.statusCode} ${r.body}`).toContain(r.statusCode);
  }
}

/** Règles qui doivent toujours tenir en base, quoi qu'il se soit passé. */
async function expectInvariants() {
  const n = async (sql: string) => (await ctx.c.pool.query<{ n: number }>(sql)).rows[0]!.n;
  expect(await n(`SELECT count(*)::int AS n FROM (SELECT slot_id FROM appointments WHERE slot_id IS NOT NULL AND status NOT IN ('cancelled', 'no_show') GROUP BY slot_id HAVING count(*) > 1) x`)).toBe(0);
  expect(
    await n(`SELECT count(*)::int AS n FROM appointments a JOIN appointments b ON a.doctor_id = b.doctor_id AND a.id < b.id
              WHERE NOT a.is_walk_in AND NOT b.is_walk_in AND a.status NOT IN ('cancelled', 'no_show') AND b.status NOT IN ('cancelled', 'no_show')
                AND tstzrange(a.starts_at, a.ends_at) && tstzrange(b.starts_at, b.ends_at)`),
  ).toBe(0);
  expect(await n(`SELECT coalesce(max(c), 0)::int AS n FROM (SELECT count(*) c FROM appointments WHERE status = 'in_consultation' GROUP BY doctor_id) x`)).toBeLessThanOrEqual(1);
  expect(await n(`SELECT count(*)::int AS n FROM (SELECT slot_id FROM waitlist_offers WHERE accepted_at IS NULL AND expires_at > '${now.toISOString()}' GROUP BY slot_id HAVING count(*) > 1) x`)).toBe(0);
  expect(await n(`SELECT count(*)::int AS n FROM (SELECT entry_id FROM waitlist_offers WHERE accepted_at IS NULL AND expires_at > '${now.toISOString()}' GROUP BY entry_id HAVING count(*) > 1) x`)).toBe(0);
}

const activeOn = async (day: string) =>
  (
    await ctx.c.pool.query<{ id: string }>(
      `SELECT id FROM appointments WHERE doctor_id = $1 AND status IN ('scheduled', 'confirmed') AND starts_at::date = $2::date`,
      [doctorId, day],
    )
  ).rows.map((r) => r.id);
const freeSlotsOn = async (day: string) =>
  (
    await ctx.c.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM slots s WHERE s.doctor_id = $1 AND s.starts_at::date = $2::date
          AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND a.status NOT IN ('cancelled', 'no_show'))`,
      [doctorId, day],
    )
  ).rows[0]!.n;

describe('scénarios simultanés', () => {
  it('1. un patient annule pendant que deux autres veulent sa place, un inscrit attend : une seule personne l’obtient', async () => {
    for (let round = 0; round < 5; round++) {
      await resetState(ctx);
      doctorId = await seedDoctor(ctx.c.pool, 'UTC');
      typeId = await seedAppointmentType(ctx.c.pool);
      const [slot] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-24T09:00:00Z'), 1)) as [string];
      const [amina, brahim, chama, driss] = await Promise.all(['Amina', 'Brahim', 'Chama', 'Driss'].map((f) => registerPatient(ctx.app, { firstName: f })));
      const booked = await bookAs(amina!, slot);
      expect(booked.statusCode).toBe(201);
      // Driss attend une place ce jour-là (aucune autre n'est libre : pas de proposition à l'inscription).
      expect((await call('POST', '/waitlist', driss!, { doctorId, fromDate: '2030-06-24', toDate: '2030-06-24' })).statusCode).toBe(201);

      const rs = await Promise.all([call('POST', `/appointments/${booked.json().id}/cancel`, amina!, {}), bookAs(brahim!, slot), bookAs(chama!, slot)]);
      expectOnly(rs, [200, 201, 409]);
      expect(rs[0]!.statusCode).toBe(200);
      const { rows } = await ctx.c.pool.query(`SELECT patient_id FROM appointments WHERE slot_id = $1 AND status NOT IN ('cancelled', 'no_show')`, [slot]);
      expect(rows.length).toBeLessThanOrEqual(1);
      // Personne n'a eu la place : elle est proposée à Driss, qui peut la prendre.
      if (rows.length === 0) {
        expect((await call('GET', '/waitlist/mine', driss!)).json().data[0].offer).toMatchObject({ slotId: slot });
        expect((await bookAs(driss!, slot)).statusCode).toBe(201);
      }
      await expectInvariants();
    }
  });

  it('2. congé posé pendant que vingt patients réservent ce jour-là : rien n’échappe, tout est annulé proprement', async () => {
    const slots = await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-24T08:00:00Z'), 20);
    const patients = await seedPatients(ctx.c.pool, 20);
    const results = await Promise.all([
      call('POST', `/doctors/${doctorId}/closures`, secretary, { from: '2030-06-24', to: '2030-06-24', reason: 'leave' }),
      ...patients.map((p, i) => deskBook(p, slots[i]!)),
    ]);
    const [closure, ...bookings] = results;
    expect(closure!.statusCode, closure!.body).toBe(201);
    // 409 : le créneau venait d'être retiré par la fermeture (SLOT_UNAVAILABLE, REMOVED).
    expectOnly(bookings, [201, 409, 422]);
    // Celles refusées le sont parce que le cabinet est fermé (ou le créneau retiré).
    for (const b of bookings.filter((r) => r.statusCode === 422)) expect(b.json().code).toBe('PRACTICE_CLOSED');

    // Les rendez-vous passés avant la fermeture sont tous listés, puis annulés avec un mot au patient.
    const overview = (await call('GET', `/doctors/${doctorId}/closures`, secretary)).json();
    const listed = overview.closures[0].appointments.map((a: { appointmentId: string }) => a.appointmentId).sort();
    expect(listed).toEqual((await activeOn('2030-06-24')).sort());
    const cancelled = await call('POST', `/doctors/${doctorId}/closures/cancel-appointments`, secretary, { from: '2030-06-24', to: '2030-06-24' });
    expect(cancelled.json()).toEqual({ cancelled: listed.length });
    expect(await activeOn('2030-06-24')).toEqual([]);
    expect(await freeSlotsOn('2030-06-24')).toBe(0);
    await expectInvariants();
  });

  it('3. jour férié : ouvert puis refermé pendant que des patients réservent', async () => {
    // 30 juillet : Fête du Trône.
    const slots = await seedSlots(ctx.c.pool, doctorId, new Date('2030-07-30T08:00:00Z'), 10);
    const patients = await seedPatients(ctx.c.pool, 10);
    expect((await deskBook(patients[0]!, slots[0]!)).json().code).toBe('PRACTICE_CLOSED');

    const opened = await Promise.all([call('PUT', `/doctors/${doctorId}/holidays/2030-07-30`, secretary, { open: true }), ...patients.slice(0, 5).map((p, i) => deskBook(p, slots[i]!))]);
    expectOnly(opened, [200, 201, 422]);
    const closed = await Promise.all([call('PUT', `/doctors/${doctorId}/holidays/2030-07-30`, secretary2, { open: false }), ...patients.slice(5).map((p, i) => deskBook(p, slots[i + 5]!))]);
    expectOnly(closed, [200, 201, 409, 422]);

    // Refermé : plus aucun créneau libre ; ceux déjà réservés apparaissent pour être annulés.
    expect(await freeSlotsOn('2030-07-30')).toBe(0);
    const overview = (await call('GET', `/doctors/${doctorId}/closures`, secretary)).json();
    const holiday = overview.holidays.find((h: { date: string }) => h.date === '2030-07-30');
    expect(holiday.open).toBe(false);
    expect(holiday.appointments.map((a: { appointmentId: string }) => a.appointmentId).sort()).toEqual((await activeOn('2030-07-30')).sort());
    await expectInvariants();
  });

  it('4. retard : deux secrétaires annoncent en même temps, balayages en parallèle : chaque patient prévenu une seule fois', async () => {
    const slots = await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-20T09:00:00Z'), 6);
    const sessions = await Promise.all(slots.map((_, i) => registerPatient(ctx.app, { firstName: `Patient${'abcdefgh'[i]}` })));
    await Promise.all(sessions.map((s, i) => call('PUT', '/me/push-tokens', s, { token: `ExponentPushToken[delay-${i}-abcdefgh]`, platform: 'android' })));
    const appts = await Promise.all(sessions.map(async (s, i) => (await bookAs(s, slots[i]!)).json().id as string));
    at('2030-06-20T08:50:00Z');
    await Promise.all(appts.slice(0, 3).map((id) => call('POST', `/appointments/${id}/check-in`, secretary)));

    // 09:20 : personne n'a été appelé, le médecin est en retard. Tout arrive en même temps.
    at('2030-06-20T09:20:00Z');
    ctx.push.sent.length = 0;
    const [a, b] = await Promise.all([
      call('POST', `/doctors/${doctorId}/delay-announcements`, secretary, { minutes: 15 }),
      call('POST', `/doctors/${doctorId}/delay-announcements`, secretary2, { minutes: 15 }),
      ctx.c.services.delayNotices.sweep(),
      ctx.c.services.delayNotices.sweep(),
    ]);
    expect(statuses([a!, b!] as LightMyRequestResponse[])).toEqual([200, 422]);
    // Chaque patient attendu reçoit l'annonce (avec son heure) une seule fois. Le message automatique,
    // s'il est parti juste avant, n'est jamais répété après l'annonce.
    await vi.waitFor(() => expect(ctx.push.sent.filter((m) => m.title === 'Environ 15 minutes de retard')).toHaveLength(6));
    const perToken = new Map<string, string[]>();
    for (const m of ctx.push.sent) perToken.set(m.to, [...(perToken.get(m.to) ?? []), m.title]);
    for (const titles of perToken.values()) {
      expect(titles.filter((t) => t === 'Environ 15 minutes de retard')).toHaveLength(1);
      expect(titles.at(-1)).toBe('Environ 15 minutes de retard');
      expect(titles.length).toBeLessThanOrEqual(2);
    }
    // Plus tard, aucun message automatique ne s'ajoute.
    at('2030-06-20T09:40:00Z');
    expect(await ctx.c.services.delayNotices.sweep()).toBe(0);
    const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM delay_announcements WHERE doctor_id = $1`, [doctorId]);
    expect(rows[0].n).toBe(1);
  });

  it('5. file d’attente : double arrivée, trois appels à la fois, annuler et appeler ensemble', async () => {
    const slots = await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-19T09:00:00Z'), 4);
    const patients = await seedPatients(ctx.c.pool, 4);
    const appts = await Promise.all(patients.map(async (p, i) => (await deskBook(p, slots[i]!)).json().id as string));
    at('2030-06-19T08:55:00Z');

    // Deux secrétaires notent la même arrivée.
    const twice = await Promise.all([call('POST', `/appointments/${appts[0]}/check-in`, secretary), call('POST', `/appointments/${appts[0]}/check-in`, secretary2)]);
    expectOnly(twice, [200, 409]);
    expect(statuses(twice)).toEqual([200, 409]);
    await Promise.all(appts.slice(1).map((id) => call('POST', `/appointments/${id}/check-in`, secretary)));

    // Le médecin clique trois fois « Appeler » (trois patients) : un seul entre en consultation.
    at('2030-06-19T09:05:00Z');
    const calls = await Promise.all(appts.slice(0, 3).map((id) => call('POST', `/appointments/${id}/start`, doctor)));
    expectOnly(calls, [200, 409, 422]);
    expect(calls.filter((r) => r.statusCode === 200)).toHaveLength(1);
    await expectInvariants();

    // Le dernier patient repart (annulé) au moment où le médecin l'appelle : un seul gagne, état cohérent.
    const inConsultation = calls.findIndex((r) => r.statusCode === 200);
    await call('POST', `/appointments/${appts[inConsultation]}/complete`, doctor);
    const race = await Promise.all([call('POST', `/appointments/${appts[3]}/cancel`, secretary, { reason: 'Patient reparti sans consulter' }), call('POST', `/appointments/${appts[3]}/start`, doctor)]);
    expectOnly(race, [200, 409, 422]);
    const { rows } = await ctx.c.pool.query<{ status: string }>(`SELECT status FROM appointments WHERE id = $1`, [appts[3]]);
    expect(['cancelled', 'in_consultation']).toContain(rows[0]!.status);
    expect(race.filter((r) => r.statusCode === 200)).toHaveLength(1);
    await expectInvariants();
  });

  it('6. même réservation envoyée deux fois (deux téléphones, réseau qui rejoue) : un seul rendez-vous', async () => {
    const [slot, other] = (await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-24T09:00:00Z'), 2)) as [string, string];
    const amina = await registerPatient(ctx.app);
    const key = randomUUID();
    const rs = await Promise.all([bookAs(amina, slot, key), bookAs(amina, slot, key), bookAs(amina, slot, key)]);
    expectOnly(rs, [200, 201, 409]);
    const ids = new Set(rs.filter((r) => r.statusCode < 300).map((r) => r.json().id));
    expect(ids.size).toBe(1);
    const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM appointments WHERE patient_id = $1`, [amina.user.patientId]);
    expect(rows[0].n).toBe(1);
    // La même clé pour un autre créneau ne crée rien de plus.
    expectOnly([await bookAs(amina, other, key)], [200, 201, 409, 422]);
    await expectInvariants();
  });

  it('7. nouveaux horaires appliqués pendant des réservations sur la période : aucun rendez-vous ne perd son créneau', async () => {
    const apply = () =>
      call('POST', `/doctors/${doctorId}/slots/generate`, secretary, { from: '2030-06-24', to: '2030-06-28', weekdays: [1, 2, 3, 4, 5], ranges: [{ start: '09:00', end: '12:00' }], slotMinutes: 30 });
    expect((await apply()).statusCode).toBe(201);
    const { rows: slots } = await ctx.c.pool.query<{ id: string }>(`SELECT id FROM slots WHERE doctor_id = $1 ORDER BY starts_at LIMIT 15`, [doctorId]);
    const patients = await seedPatients(ctx.c.pool, 15);
    const rs = await Promise.all([
      call('POST', `/doctors/${doctorId}/slots/generate`, secretary2, { from: '2030-06-24', to: '2030-06-28', weekdays: [1, 2, 3, 4, 5], ranges: [{ start: '10:00', end: '12:00' }], slotMinutes: 30 }),
      ...patients.map((p, i) => deskBook(p, slots[i]!.id)),
    ]);
    expectOnly(rs, [201, 404, 409, 422]);
    // Chaque rendez-vous actif garde son créneau, qui existe toujours.
    const { rows } = await ctx.c.pool.query(
      `SELECT count(*)::int AS n FROM appointments a WHERE a.status IN ('scheduled', 'confirmed') AND (a.slot_id IS NULL OR NOT EXISTS (SELECT 1 FROM slots s WHERE s.id = a.slot_id))`,
    );
    expect(rows[0].n).toBe(0);
    await expectInvariants();
  });

  it('8. liste d’attente : annulations, retraits et balayages en même temps : jamais deux propositions pour une place', async () => {
    const slots = await seedSlots(ctx.c.pool, doctorId, new Date('2030-06-24T09:00:00Z'), 6);
    const holders = await Promise.all(slots.map((_, i) => registerPatient(ctx.app, { firstName: `Hamza${'abcdefgh'[i]}` })));
    const appts = await Promise.all(holders.map(async (s, i) => (await bookAs(s, slots[i]!)).json().id as string));
    const waiters = await Promise.all(Array.from({ length: 8 }, (_, i) => registerPatient(ctx.app, { firstName: `Wafae${'abcdefgh'[i]}` })));
    const entries = await Promise.all(waiters.map(async (s) => (await call('POST', '/waitlist', s, { doctorId, fromDate: '2030-06-24', toDate: '2030-06-24' })).json().id as string));

    const rs = await Promise.all([
      ...appts.map((id, i) => call('POST', `/appointments/${id}/cancel`, holders[i]!, {})),
      ...entries.slice(0, 3).map((id, i) => call('DELETE', `/waitlist/${id}`, waiters[i]!)),
    ]);
    expectOnly(rs, [200, 204]);
    await Promise.all([ctx.c.services.waitlist.sweep(), ctx.c.services.waitlist.sweep(), ctx.c.services.waitlist.sweep()]);
    await expectInvariants();
    // Les 5 inscrits restants ont chacun au plus une place ; jamais un inscrit retiré.
    const { rows } = await ctx.c.pool.query(
      `SELECT e.status, count(o.id)::int AS offers FROM waitlist_entries e LEFT JOIN waitlist_offers o ON o.entry_id = e.id AND o.accepted_at IS NULL AND o.expires_at > $1
        GROUP BY e.id, e.status`,
      [now],
    );
    for (const r of rows) {
      if (r.status === 'cancelled') expect(r.offers).toBe(0);
      else expect(r.offers).toBeLessThanOrEqual(1);
    }
    // Les places proposées : 5 inscrits, 6 places libérées → chacun en a une.
    expect(rows.filter((r) => r.offers === 1)).toHaveLength(5);
  });
});
