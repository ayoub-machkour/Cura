/**
 * Tableau de bord du médecin : chiffres exacts sur un jeu de rendez-vous connu, et accès réservé.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { previousPeriod } from '../../src/modules/stats/stats.service';
import { as, createTestContext, registerPatient, resetState, type Session, seedDoctor, seedPatients, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let doctor: Session;
let secretary: Session;
let appUser: Session;
let b: string;
let c: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());

interface Visit {
  patientId: string;
  at: string; // heure du RDV (UTC, le médecin est en UTC)
  status: 'completed' | 'cancelled' | 'no_show' | 'scheduled';
  source?: 'mobile' | 'desk' | 'phone';
  walkIn?: boolean;
  checkedIn?: string;
  started?: string;
  done?: string;
  cancelledAt?: string;
  cancelledBy?: string;
}

async function visit(v: Visit): Promise<void> {
  const start = new Date(v.at);
  const end = new Date(start.getTime() + 20 * 60_000);
  const needsSlot = !v.walkIn && (v.status === 'completed' || v.status === 'scheduled');
  const slotId = needsSlot
    ? (await ctx.c.pool.query<{ id: string }>(`INSERT INTO slots (doctor_id, starts_at, ends_at) VALUES ($1, $2, $3) RETURNING id`, [doctorId, start, end])).rows[0]!.id
    : null;
  const { rows } = await ctx.c.pool.query<{ id: string }>(
    `INSERT INTO appointments (doctor_id, patient_id, appointment_type_id, slot_id, is_walk_in, starts_at, ends_at, source,
                               idempotency_key, status, checked_in_at, consultation_started_at, completed_at, cancelled_at, no_show_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, gen_random_uuid(), $9::appointment_status, $10, $11, $12, $13,
             CASE WHEN $9 = 'no_show' THEN $6::timestamptz END)
     RETURNING id`,
    [doctorId, v.patientId, typeId, slotId, v.walkIn ?? false, start, end, v.source ?? 'desk', v.status,
     v.checkedIn ?? null, v.started ?? null, v.done ?? null, v.cancelledAt ?? null],
  );
  if (v.status === 'cancelled') {
    await ctx.c.pool.query(
      `INSERT INTO appointment_status_changes (appointment_id, from_status, to_status, actor_user_id) VALUES ($1, 'scheduled', 'cancelled', $2)`,
      [rows[0]!.id, v.cancelledBy ?? null],
    );
  }
}

beforeEach(async () => {
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool, 'UTC');
  typeId = (
    await ctx.c.pool.query<{ id: string }>(
      `INSERT INTO appointment_types (code, label, duration_minutes, color_hex, default_price_cents, doctor_id)
       VALUES ('CONSULT', 'Consultation', 20, '#2563EB', 20000, $1) RETURNING id`,
      [doctorId],
    )
  ).rows[0]!.id;
  [doctor, secretary, appUser] = await Promise.all([staffSession(ctx, 'doctor', doctorId), staffSession(ctx, 'secretary'), registerPatient(ctx.app)]);
  [b, c] = await seedPatients(ctx.c.pool, 2) as [string, string];
  const a = appUser.user.patientId!;

  // Semaine précédente : B déjà reçu (il n'est donc pas « nouveau »).
  await visit({ patientId: b, at: '2025-03-05T10:00Z', status: 'completed', checkedIn: '2025-03-05T10:00Z', started: '2025-03-05T10:00Z', done: '2025-03-05T10:20Z' });
  // Semaine du 10 au 16 mars 2025.
  await visit({ patientId: a, at: '2025-03-10T09:00Z', status: 'completed', source: 'mobile', checkedIn: '2025-03-10T08:55Z', started: '2025-03-10T09:10Z', done: '2025-03-10T09:30Z' });
  await visit({ patientId: b, at: '2025-03-11T10:00Z', status: 'completed', checkedIn: '2025-03-11T10:05Z', started: '2025-03-11T10:15Z', done: '2025-03-11T10:35Z' });
  await visit({ patientId: c, at: '2025-03-12T11:00Z', status: 'no_show', source: 'phone' });
  await visit({ patientId: a, at: '2025-03-13T09:00Z', status: 'cancelled', source: 'mobile', cancelledAt: '2025-03-13T08:00Z', cancelledBy: appUser.user.id });
  await visit({ patientId: b, at: '2025-03-14T09:00Z', status: 'cancelled', cancelledAt: '2025-03-10T12:00Z', cancelledBy: secretary.user.id });
  await visit({ patientId: c, at: '2025-03-14T15:00Z', status: 'completed', walkIn: true, checkedIn: '2025-03-14T15:00Z', started: '2025-03-14T15:20Z', done: '2025-03-14T15:40Z' });
  // Un créneau resté libre.
  await ctx.c.pool.query(`INSERT INTO slots (doctor_id, starts_at, ends_at) VALUES ($1, '2025-03-15T09:00Z', '2025-03-15T09:20Z')`, [doctorId]);
});

const stats = (s: Session, query = 'from=2025-03-10&to=2025-03-16') => ctx.app.inject({ method: 'GET', url: `/api/v1/stats?${query}`, headers: as(s) });

describe('GET /stats', () => {
  it('chiffres de la période, comparaison avec la précédente, jours, soins, affluence et application', async () => {
    const res = await stats(doctor);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.summary).toEqual({
      total: 6,
      completed: 3,
      cancelledByPatient: 1,
      cancelledByPractice: 1,
      lateCancellations: 1,
      noShow: 1,
      pending: 0,
      walkIns: 1,
      bookedFromApp: 2,
      bookedAtDesk: 2,
      bookedByPhone: 1,
      estimatedRevenueCents: 60000,
      patientsSeen: 3,
      newPatients: 2,
      avgWaitMinutes: 13.3,
      avgConsultationMinutes: 20,
      slots: 3,
      bookedSlots: 2,
    });
    expect(body.previous).toMatchObject({ total: 1, completed: 1, newPatients: 1, estimatedRevenueCents: 20000 });
    expect(body.days).toEqual([
      { date: '2025-03-10', total: 1, completed: 1, cancelled: 0, noShow: 0 },
      { date: '2025-03-11', total: 1, completed: 1, cancelled: 0, noShow: 0 },
      { date: '2025-03-12', total: 1, completed: 0, cancelled: 0, noShow: 1 },
      { date: '2025-03-13', total: 1, completed: 0, cancelled: 1, noShow: 0 },
      { date: '2025-03-14', total: 2, completed: 1, cancelled: 1, noShow: 0 },
    ]);
    expect(body.cares).toEqual([{ appointmentTypeId: typeId, label: 'Consultation', completed: 3, revenueCents: 60000 }]);
    expect(body.hours).toEqual([
      { weekday: 1, hour: 9, count: 1 },
      { weekday: 2, hour: 10, count: 1 },
      { weekday: 5, hour: 15, count: 1 },
    ]);
    expect(body.app).toEqual({ patients: 3, withApp: 1 });
  });

  it('les jours sont ceux du fuseau du médecin', async () => {
    await ctx.c.pool.query(`UPDATE doctors SET timezone = 'Asia/Tokyo' WHERE id = $1`, [doctorId]);
    // 15:00 UTC le 14 = 00:00 le 15 à Tokyo : la venue sans RDV passe au samedi.
    const body = (await stats(doctor, 'from=2025-03-15&to=2025-03-15')).json();
    expect(body.summary.walkIns).toBe(1);
    expect(body.hours).toEqual([{ weekday: 6, hour: 0, count: 1 }]);
  });

  it('période invalide ou trop longue : 400', async () => {
    expect((await stats(doctor, 'from=2025-03-16&to=2025-03-10')).statusCode).toBe(400);
    expect((await stats(doctor, 'from=2024-01-01&to=2025-01-01')).statusCode).toBe(400);
    expect((await stats(doctor, 'from=2024-01-01&to=2024-12-31')).statusCode).toBe(200);
  });

  it('réservé au médecin : 403 pour le secrétariat, l’administrateur et le patient', async () => {
    const admin = await staffSession(ctx, 'admin');
    for (const s of [secretary, admin, appUser]) expect((await stats(s)).statusCode).toBe(403);
  });
});

describe('previousPeriod', () => {
  it('même durée, juste avant', () => {
    expect(previousPeriod('2025-03-10', '2025-03-16')).toEqual({ from: '2025-03-03', to: '2025-03-09' });
    expect(previousPeriod('2025-03-01', '2025-03-01')).toEqual({ from: '2025-02-28', to: '2025-02-28' });
  });
});
