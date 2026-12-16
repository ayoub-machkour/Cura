/**
 * Réservation : concurrence RÉELLE contre PostgreSQL + Redis, et parcours HTTP complets.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SlotUnavailableError } from '../../src/modules/booking/booking.errors';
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
  tomorrowAt10,
} from './helpers';

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let slotIds: string[];

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool);
  typeId = await seedAppointmentType(ctx.c.pool);
  slotIds = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 6); // 10:00 → 12:00
});

/** Créneaux ouverts par jour (heure du cabinet) : nombre, réservés, premier début, dernière fin. */
async function openSlotsByDay(doctorId: string, tz: string, from: string, to: string) {
  const { rows } = await ctx.c.pool.query(
    `SELECT to_char(s.starts_at AT TIME ZONE $2, 'YYYY-MM-DD') AS date, count(*)::int AS slots,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND a.status NOT IN ('cancelled', 'no_show')))::int AS booked,
            to_char(min(s.starts_at AT TIME ZONE $2), 'HH24:MI') AS first, to_char(max(s.ends_at AT TIME ZONE $2), 'HH24:MI') AS last
       FROM slots s
      WHERE s.doctor_id = $1 AND s.status = 'open'
        AND s.starts_at >= ($3::date::timestamp AT TIME ZONE $2) AND s.starts_at < (($4::date + 1)::timestamp AT TIME ZONE $2)
      GROUP BY 1 ORDER BY 1`,
    [doctorId, tz, from, to],
  );
  return rows;
}

describe('concurrence', () => {
  it('50 patients réservent le même créneau au même instant → exactement 1 gagnant', async () => {
    const patients = await seedPatients(ctx.c.pool, 50);
    const target = slotIds[2]!;

    const results = await Promise.allSettled(
      patients.map((patientId) =>
        ctx.c.services.booking.book({ patientId, slotId: target, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'mobile' }),
      ),
    );

    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(49);

    for (const r of lost) {
      expect(r.reason).toBeInstanceOf(SlotUnavailableError);
      const err = r.reason as SlotUnavailableError;
      expect(['ALREADY_BOOKED', 'LOCK_CONTENTION']).toContain(err.reason);
      expect(err.alternatives.length).toBeGreaterThan(0);
      expect(err.alternatives.map((a) => a.id)).not.toContain(target);
    }
    // Les alternatives sont les plus proches du créneau demandé (10:40) : 10:20 et 11:00.
    const first = (lost[0]!.reason as SlotUnavailableError).alternatives.slice(0, 2).map((a) => a.id).sort();
    expect(first).toEqual([slotIds[1], slotIds[3]].sort());

    const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM appointments WHERE slot_id = $1`, [target]);
    expect(rows[0].n).toBe(1);
  });

  it('10 envois simultanés de la MÊME requête (retry réseau) → 1 seul RDV, les autres sont des rejeux', async () => {
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        ctx.c.services.booking.book({ patientId: patientId!, slotId: slotIds[0]!, appointmentTypeId: typeId, idempotencyKey: key, source: 'mobile' }),
      ),
    );
    expect(new Set(results.map((r) => r.appointment.id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
  });

  describe('un même client lance 5 réservations simultanées', () => {
    it('sur 5 créneaux différents : la limite de 3 RDV à venir tient malgré la concurrence', async () => {
      const [patientId] = await seedPatients(ctx.c.pool, 1);
      const results = await Promise.allSettled(
        slotIds.slice(0, 5).map((slotId) =>
          ctx.c.services.booking.book({ patientId: patientId!, slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'mobile' }),
        ),
      );
      const ok = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(ok).toHaveLength(3);
      expect(refused.map((r) => r.reason.code)).toEqual(['BOOKING_LIMIT_REACHED', 'BOOKING_LIMIT_REACHED']);
      const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM appointments WHERE patient_id = $1`, [patientId]);
      expect(rows[0].n).toBe(3);
    });

    it('sur le MÊME créneau (5 clés différents, ex. 5 appareils) : 1 réservation, 4 conflits avec alternatives', async () => {
      const [patientId] = await seedPatients(ctx.c.pool, 1);
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          ctx.c.services.booking.book({ patientId: patientId!, slotId: slotIds[0]!, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'mobile' }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(refused).toHaveLength(4);
      for (const r of refused) {
        expect(r.reason).toBeInstanceOf(SlotUnavailableError);
        expect((r.reason as SlotUnavailableError).alternatives.length).toBeGreaterThan(0);
      }
    });

    it('via HTTP avec la même session : 3 × 201 puis 2 × 422, sans erreur serveur', async () => {
      const patient = await registerPatient(ctx.app);
      const responses = await Promise.all(
        slotIds.slice(0, 5).map((slotId) =>
          ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(patient), payload: { slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID() } }),
        ),
      );
      expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 201, 201, 422, 422]);
      const mine = await ctx.app.inject({ method: 'GET', url: '/api/v1/appointments/me', headers: as(patient) });
      expect(mine.json().data).toHaveLength(3);
    });

    it('le secrétariat n’est pas soumis à la limite', async () => {
      const [patientId] = await seedPatients(ctx.c.pool, 1);
      for (const slotId of slotIds.slice(0, 5)) {
        await ctx.c.services.booking.book({ patientId: patientId!, slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'desk' });
      }
      const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM appointments WHERE patient_id = $1`, [patientId]);
      expect(rows[0].n).toBe(5);
    });
  });

  it('jeton encore valide d’un compte supprimé entre-temps → 401 (et non 500), rien n’est créé', async () => {
    const patient = await registerPatient(ctx.app);
    await ctx.c.pool.query(`DELETE FROM users WHERE id = $1`, [patient.user.id]);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(patient),
      payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('SESSION_INVALID');
    const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM appointments`);
    expect(rows[0].n).toBe(0); // transaction annulée
  });

  it('réservation pour un patient inexistant → 404 (et non 500)', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(secretary),
      payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID(), patientId: randomUUID() },
    });
    expect(res.statusCode).toBe(404);
  });

  it('les contraintes SQL bloquent une double réservation même en contournant le service', async () => {
    const [p1, p2] = await seedPatients(ctx.c.pool, 2);
    const insert = (patientId: string, slotId: string | null) =>
      ctx.c.pool.query(
        `INSERT INTO appointments (doctor_id, patient_id, appointment_type_id, slot_id, starts_at, ends_at, source, idempotency_key)
         SELECT doctor_id, $1, $2, $3, starts_at, ends_at, 'desk', gen_random_uuid() FROM slots WHERE id = $4`,
        [patientId, typeId, slotId, slotIds[0]],
      );
    await insert(p1!, slotIds[0]!);
    // Même créneau : rejeté par l'exclusion (chevauchement) ou l'index unique, selon celle évaluée en premier.
    await expect(insert(p2!, slotIds[0]!)).rejects.toMatchObject({ code: expect.stringMatching(/^(23505|23P01)$/) });
    // Un RDV « programmé » sans créneau n'a pas de sens : seuls un walk-in (déjà arrivé) ou un RDV annulé/manqué s'en passent.
    await expect(insert(p2!, null)).rejects.toMatchObject({ code: '23514', constraint: 'ck_appointments_detached' });
  });

  it('un patient ne peut pas avoir deux RDV qui se chevauchent (médecins différents)', async () => {
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const otherDoctor = await seedDoctor(ctx.c.pool);
    const [otherSlot] = await seedSlots(ctx.c.pool, otherDoctor, tomorrowAt10(), 1);
    const book = (slotId: string) =>
      ctx.c.services.booking.book({ patientId: patientId!, slotId, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'desk' });

    await book(slotIds[0]!);
    await expect(book(otherSlot!)).rejects.toMatchObject({ code: 'PATIENT_TIME_CONFLICT' });
  });
});

describe('parcours HTTP patient', () => {
  it('réserve, voit son RDV, annule · le créneau redevient disponible', async () => {
    const patient = await registerPatient(ctx.app);
    const book = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(patient),
      payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID(), note: 'Douleur < 3 jours' },
    });
    expect(book.statusCode).toBe(201);
    const appointment = book.json();
    expect(appointment).toMatchObject({ patientId: patient.user.patientId, status: 'confirmed', source: 'mobile' });

    const mine = await ctx.app.inject({ method: 'GET', url: '/api/v1/appointments/me', headers: as(patient) });
    expect(mine.json().data.map((a: { id: string }) => a.id)).toEqual([appointment.id]);

    const cancel = await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${appointment.id}/cancel`, headers: as(patient), payload: { reason: 'Empêchement' } });
    expect(cancel.json().status).toBe('cancelled');

    const other = await registerPatient(ctx.app);
    const rebook = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(other),
      payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() },
    });
    expect(rebook.statusCode).toBe(201);
  });

  it('409 + alternatives quand le créneau est déjà pris', async () => {
    const a = await registerPatient(ctx.app);
    const b = await registerPatient(ctx.app);
    const payload = () => ({ slotId: slotIds[1], appointmentTypeId: typeId, idempotencyKey: randomUUID() });
    await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(a), payload: payload() });

    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(b), payload: payload() });
    expect(res.statusCode).toBe(409);
    const body = res.json();
    expect(body).toMatchObject({ code: 'SLOT_UNAVAILABLE', reason: 'ALREADY_BOOKED' });
    expect(body.alternatives.length).toBe(3);
  });

  it('pré-réservation Redis : un autre patient est refusé (HELD_BY_OTHER), le détenteur réserve', async () => {
    const holder = await registerPatient(ctx.app);
    const other = await registerPatient(ctx.app);

    const hold = await ctx.app.inject({ method: 'POST', url: `/api/v1/slots/${slotIds[3]}/hold`, headers: as(holder), payload: { appointmentTypeId: typeId } });
    expect(hold.statusCode).toBe(200);
    const { holdToken } = hold.json();

    const blocked = await ctx.app.inject({ method: 'POST', url: `/api/v1/slots/${slotIds[3]}/hold`, headers: as(other), payload: { appointmentTypeId: typeId } });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().reason).toBe('HELD_BY_OTHER');

    const stolen = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(other),
      payload: { slotId: slotIds[3], appointmentTypeId: typeId, idempotencyKey: randomUUID() },
    });
    expect(stolen.statusCode).toBe(409);

    const booked = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/appointments',
      headers: as(holder),
      payload: { slotId: slotIds[3], appointmentTypeId: typeId, idempotencyKey: randomUUID(), holdToken },
    });
    expect(booked.statusCode).toBe(201);
  });

  it('une seule pré-réservation par compte : en prendre une autre libère la précédente (un compte ne peut pas bloquer tout l’agenda)', async () => {
    const squatter = await registerPatient(ctx.app);
    const other = await registerPatient(ctx.app);
    const hold = (who: typeof squatter, slotId: string) =>
      ctx.app.inject({ method: 'POST', url: `/api/v1/slots/${slotId}/hold`, headers: as(who), payload: { appointmentTypeId: typeId } });

    expect((await hold(squatter, slotIds[3]!)).statusCode).toBe(200);
    expect((await hold(squatter, slotIds[4]!)).statusCode).toBe(200);
    // Le premier créneau est de nouveau libre pour les autres ; le second reste tenu.
    expect((await hold(other, slotIds[3]!)).statusCode).toBe(200);
    const blocked = await hold(other, slotIds[4]!);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().reason).toBe('HELD_BY_OTHER');
    // Re-toucher le même créneau garde la même pré-réservation (idempotent).
    expect((await hold(squatter, slotIds[4]!)).statusCode).toBe(200);
  });

  it('pré-réservations simultanées d’un même compte sur 6 créneaux : il n’en reste qu’une', async () => {
    const squatter = await registerPatient(ctx.app);
    const other = await registerPatient(ctx.app);
    const hold = (who: typeof squatter, slotId: string) =>
      ctx.app.inject({ method: 'POST', url: `/api/v1/slots/${slotId}/hold`, headers: as(who), payload: { appointmentTypeId: typeId } });

    await Promise.all(slotIds.map((id) => hold(squatter, id)));
    const others = [];
    for (const id of slotIds) others.push((await hold(other, id)).statusCode);
    // L'autre patient obtient tous les créneaux sauf, au plus, un.
    expect(others.filter((s) => s === 409).length).toBeLessThanOrEqual(1);
  });

  it('un patient ne peut pas annuler le RDV d’un autre (404, existence non révélée)', async () => {
    const a = await registerPatient(ctx.app);
    const b = await registerPatient(ctx.app);
    const booked = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(a), payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${booked.json().id}/cancel`, headers: as(b), payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it('un patient ne peut pas réserver pour quelqu’un d’autre', async () => {
    const a = await registerPatient(ctx.app);
    const [victim] = await seedPatients(ctx.c.pool, 1);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(a), payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID(), patientId: victim } });
    expect(res.statusCode).toBe(403);
  });
});

describe('créneaux et agenda (cabinet)', () => {
  it('horaires dans le fuseau du médecin ; relancés à l’identique : rien ne change', async () => {
    const desk = await staffSession(ctx, 'secretary');
    const doctor = await seedDoctor(ctx.c.pool, 'Europe/Paris');
    // Du lundi 4 au dimanche 10 janvier 2027 : 5 jours ouvrés.
    const payload = { from: '2027-01-04', to: '2027-01-10', weekdays: [1, 2, 3, 4, 5], ranges: [{ start: '09:00', end: '12:00' }], slotMinutes: 30 };
    const apply = (body: object) => ctx.app.inject({ method: 'POST', url: `/api/v1/doctors/${doctor}/slots/generate`, headers: as(desk), payload: body });

    const first = await apply(payload);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ dryRun: false, created: 5 * 6, removed: 0, unchanged: 0, outsideCount: 0 });
    expect(first.json().createdDays).toEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08']);

    expect((await apply(payload)).json()).toMatchObject({ created: 0, removed: 0, unchanged: 30 });

    // Par jour, en heure du cabinet ; samedi et dimanche absents.
    expect(await openSlotsByDay(doctor, 'Europe/Paris', '2027-01-08', '2027-01-11')).toEqual([{ date: '2027-01-08', slots: 6, booked: 0, first: '09:00', last: '12:00' }]);

    // 09:00 à Paris en hiver (UTC+1) = 08:00 UTC.
    const { rows } = await ctx.c.pool.query(`SELECT min(starts_at) AS first FROM slots WHERE doctor_id = $1`, [doctor]);
    expect((rows[0].first as Date).toISOString()).toBe('2027-01-04T08:00:00.000Z');
  });

  it('nouveaux horaires : ils REMPLACENT les anciens (aperçu d’abord), sans jamais toucher un rendez-vous', async () => {
    const desk = await staffSession(ctx, 'secretary');
    const doctor = await seedDoctor(ctx.c.pool, 'UTC');
    const apply = (body: object) => ctx.app.inject({ method: 'POST', url: `/api/v1/doctors/${doctor}/slots/generate`, headers: as(desk), payload: body });
    const summary = () => openSlotsByDay(doctor, 'UTC', '2027-01-04', '2027-01-10');

    // Ancien planning trop large : 09:00 à 22:00, du lundi au samedi.
    const week = { from: '2027-01-04', to: '2027-01-10', slotMinutes: 30 };
    await apply({ ...week, weekdays: [1, 2, 3, 4, 5, 6], ranges: [{ start: '09:00', end: '22:00' }] });

    // Un patient a réservé lundi 19:00 (hors des futurs horaires), un autre lundi 10:00 (dans les horaires).
    const slotAt = async (iso: string) =>
      (await ctx.c.pool.query(`SELECT id FROM slots WHERE doctor_id = $1 AND starts_at = $2`, [doctor, iso])).rows[0].id as string;
    const book = async (iso: string, firstName: string) => {
      const p = await registerPatient(ctx.app, { firstName });
      const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(p), payload: { slotId: await slotAt(iso), appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
      expect(res.statusCode).toBe(201);
      return res.json().id as string;
    };
    const evening = await book('2027-01-04T19:00:00.000Z', 'Samira'); // 19:00 (médecin en UTC)
    await book('2027-01-04T10:00:00.000Z', 'Youssef'); // 10:00
    // Un RDV annulé sur le créneau du mardi 20:00 : il ne doit pas empêcher de supprimer ce créneau.
    const cancelledSlot = await slotAt('2027-01-05T20:00:00.000Z');
    const cancelledBy = await registerPatient(ctx.app);
    const cancelled = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(cancelledBy), payload: { slotId: cancelledSlot, appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
    await ctx.app.inject({ method: 'POST', url: `/api/v1/appointments/${cancelled.json().id}/cancel`, headers: as(cancelledBy), payload: {} });

    // Les vrais horaires : 09:00 à 12:00 et 14:00 à 18:00, du lundi au vendredi.
    const real = { ...week, weekdays: [1, 2, 3, 4, 5], ranges: [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }] };
    const before = await summary();
    const preview = (await apply({ ...real, dryRun: true })).json();
    expect(preview).toMatchObject({ dryRun: true, created: 0, unchanged: 5 * 14, outsideCount: 1 });
    // Lun-ven : 26 créneaux par jour avant, 14 gardés ; samedi : 26 retirés ; le RDV de 19:00 reste.
    expect(preview.removed).toBe(5 * 26 + 26 - 5 * 14 - 1);
    expect(preview.outside).toEqual([expect.objectContaining({ appointmentId: evening, patientFirstName: 'Samira', startsAt: '2027-01-04T19:00:00.000Z' })]);
    expect(await summary()).toEqual(before); // l'aperçu n'a rien changé

    const applied = (await apply(real)).json();
    expect(applied).toMatchObject({ dryRun: false, removed: preview.removed, unchanged: 70, outsideCount: 1 });
    expect(await summary()).toEqual([
      { date: '2027-01-04', slots: 15, booked: 2, first: '09:00', last: '19:30' }, // + le RDV gardé de 19:00
      ...['2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'].map((date) => ({ date, slots: 14, booked: 0, first: '09:00', last: '18:00' })),
    ]);
    // Rien n'est réservable à 13:00 ni le samedi. Le créneau du RDV annulé est supprimé (pas gardé « bloqué ») ;
    // le RDV annulé reste dans l'historique, à son heure, détaché de son créneau, et n'est pas un walk-in.
    expect((await ctx.c.pool.query(`SELECT 1 FROM slots WHERE id = $1`, [cancelledSlot])).rowCount).toBe(0);
    const { rows } = await ctx.c.pool.query(`SELECT status, slot_id, is_walk_in, starts_at FROM appointments WHERE id = $1`, [cancelled.json().id]);
    expect(rows[0]).toMatchObject({ status: 'cancelled', slot_id: null, is_walk_in: false, starts_at: new Date('2027-01-05T20:00:00.000Z') });

    // On rouvre le soir en créneaux de 20 min : rien ne gêne plus à 20:00 (avant, l'ancien créneau bloqué
    // de 20:00-20:30 empêchait 20:00-20:20 et 20:20-20:40 : un trou dans l'agenda).
    const evenings = (await apply({ ...real, slotMinutes: 20, ranges: [{ start: '19:00', end: '21:00' }] })).json();
    expect(evenings.skipped).toBe(2); // seulement autour du RDV gardé de lundi 19:00 (19:00-19:20 et 19:20-19:40)
    const tuesday = (await summary()).find((d: { date: string }) => d.date === '2027-01-05');
    expect(tuesday).toMatchObject({ slots: 6, first: '19:00', last: '21:00' });
    await apply(real);

    // Créneaux de 20 min au lieu de 30 : le RDV de 10:00 (ancien créneau 10:00-10:30) est DANS les horaires,
    // il n'est pas signalé ; seul celui de 19:00 l'est. Les nouveaux créneaux qui le chevauchent ne sont pas créés.
    const shorter = (await apply({ ...real, slotMinutes: 20, dryRun: true })).json();
    expect(shorter.outside.map((a: { patientFirstName: string }) => a.patientFirstName)).toEqual(['Samira']);
    expect(shorter.outsideCount).toBe(1);
    expect(shorter.skipped).toBe(2); // 10:00-10:20 et 10:20-10:40
  });

  it('créneau EN COURS resté libre : visible du cabinet (place pour un sans-RDV), jamais du patient ; terminé : invisible', async () => {
    const { rows } = await ctx.c.pool.query<{ id: string }>(
      `INSERT INTO slots (doctor_id, starts_at, ends_at) VALUES
         ($1, now() - interval '50 minutes', now() - interval '30 minutes'),
         ($1, now() - interval '10 minutes', now() + interval '10 minutes')
       RETURNING id`,
      [doctorId],
    );
    const [ended, current] = rows.map((r) => r.id);
    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const ids = async (s: Session) =>
      (await ctx.app.inject({ method: 'GET', url: `/api/v1/doctors/${doctorId}/slots?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=50`, headers: as(s) }))
        .json()
        .data.map((x: { id: string }) => x.id) as string[];
    const desk = await ids(await staffSession(ctx, 'secretary'));
    expect(desk).toContain(current);
    expect(desk).not.toContain(ended);
    expect(await ids(await registerPatient(ctx.app))).not.toContain(current);
  });

  it('les créneaux réservés disparaissent de la liste des disponibilités (paginée)', async () => {
    const patient = await registerPatient(ctx.app);
    await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(patient), payload: { slotId: slotIds[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() } });

    const from = new Date(Date.now()).toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const page1 = await ctx.app.inject({ method: 'GET', url: `/api/v1/doctors/${doctorId}/slots?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=3`, headers: as(patient) });
    expect(page1.statusCode).toBe(200);
    const body1 = page1.json();
    expect(body1.data).toHaveLength(3);
    expect(body1.data.map((s: { id: string }) => s.id)).not.toContain(slotIds[0]);

    const page2 = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/doctors/${doctorId}/slots?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=3&cursor=${body1.page.nextCursor}`,
      headers: as(patient),
    });
    expect(page2.json().data).toHaveLength(2);
    expect(page2.json().page.hasMore).toBe(false);
  });

  it('le secrétariat consulte l’agenda et réserve pour un patient', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    const book = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(secretary), payload: { slotId: slotIds[4], appointmentTypeId: typeId, idempotencyKey: randomUUID(), patientId } });
    expect(book.statusCode).toBe(201);
    expect(book.json().source).toBe('desk');

    const from = new Date().toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const agenda = await ctx.app.inject({ method: 'GET', url: `/api/v1/appointments?doctorId=${doctorId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, headers: as(secretary) });
    expect(agenda.statusCode).toBe(200);
    expect(agenda.json().data).toHaveLength(1);
    // L'agenda affiche directement qui vient, sans requête supplémentaire par ligne.
    expect(agenda.json().data[0]).toMatchObject({ patientId, patientFirstName: 'Patient', patientLastName: 'NomBAA', patientPhone: '+212600000001' });
  });

  it('chaque réservation écrit un événement dans l’outbox (même transaction)', async () => {
    const [patientId] = await seedPatients(ctx.c.pool, 1);
    await ctx.c.services.booking.book({ patientId: patientId!, slotId: slotIds[5]!, appointmentTypeId: typeId, idempotencyKey: randomUUID(), source: 'desk' });
    const { rows } = await ctx.c.pool.query(`SELECT event_type FROM outbox_events`);
    expect(rows.map((r) => r.event_type)).toEqual(['appointment.booked']);
  });
});
