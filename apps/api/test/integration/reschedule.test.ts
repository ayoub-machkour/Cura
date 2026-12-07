/**
 * Déplacer un rendez-vous : le nouveau créneau est pris et l'ancien libéré dans la même
 * transaction ; même soin ; notification « déplacé » (pas « annulé » + « nouveau ») ; rejouable ;
 * patient pour ses rendez-vous seulement, chez le même médecin.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  titularSession,
  tomorrowAt10,
} from './helpers';

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let slots: string[];
let secretary: Session;
let patient: Session;
let pid: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ({ doctorId } = await titularSession(ctx));
  secretary = await staffSession(ctx, 'secretary');
  patient = await registerPatient(ctx.app, { firstName: 'Amina' });
  pid = patient.user.patientId!;
  typeId = await seedAppointmentType(ctx.c.pool);
  slots = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 4);
});

const req = (s: Session, method: 'GET' | 'POST', url: string, payload?: object) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: as(s), ...(payload ? { payload } : {}) });

async function book(s: Session, slotId: string): Promise<string> {
  const res = await req(s, 'POST', '/appointments', {
    slotId,
    appointmentTypeId: typeId,
    idempotencyKey: randomUUID(),
    ...(s === patient ? {} : { patientId: pid }),
  });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}
const move = (s: Session, id: string, slotId: string, idempotencyKey = randomUUID()) =>
  req(s, 'POST', `/appointments/${id}/reschedule`, { slotId, idempotencyKey });

const kinds = async (audience: 'cabinet' | 'patient') =>
  (await ctx.c.pool.query<{ kind: string }>(`SELECT kind FROM notifications WHERE audience = $1 ORDER BY created_at, kind`, [audience])).rows.map(
    (r) => r.kind,
  );

describe('déplacer un rendez-vous', () => {
  it('par le patient : nouveau créneau confirmé, ancien libéré, le cabinet est prévenu « déplacé »', async () => {
    const id = await book(patient, slots[0]!);
    const res = await move(patient, id, slots[2]!);
    expect(res.statusCode).toBe(200);
    const moved = res.json();
    expect(moved).toMatchObject({ slotId: slots[2], appointmentTypeId: typeId, status: 'confirmed', patientId: pid });
    expect(moved.id).not.toBe(id);

    const { rows } = await ctx.c.pool.query(`SELECT id, status, cancel_reason, rescheduled_from FROM appointments ORDER BY created_at`);
    expect(rows).toEqual([
      expect.objectContaining({ id, status: 'cancelled', cancel_reason: 'Rendez-vous déplacé', rescheduled_from: null }),
      expect.objectContaining({ id: moved.id, status: 'confirmed', rescheduled_from: id }),
    ]);
    expect(await kinds('cabinet')).toEqual(['booked_online', 'rescheduled_by_patient']);

    // L'ancien créneau est de nouveau libre : un autre patient le prend.
    const other = await registerPatient(ctx.app, { firstName: 'Youssef' });
    expect((await req(other, 'POST', '/appointments', { slotId: slots[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() })).statusCode).toBe(201);
  });

  it('par le cabinet : le patient reconfirme la nouvelle heure ; prévenu « déplacé », pas « annulé » ; activité tracée', async () => {
    const id = await book(secretary, slots[0]!);
    const res = await move(secretary, id, slots[1]!);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('scheduled');
    expect(await kinds('patient')).toEqual(['booked_by_cabinet', 'rescheduled_by_cabinet']);
    const { rows } = await ctx.c.pool.query(`SELECT action FROM activity_log WHERE subject_id = $1`, [res.json().id]);
    expect(rows.map((r) => r.action)).toEqual(['appointment.rescheduled']);
  });

  it('rejouable : la même clé renvoie le même rendez-vous, sans rien déplacer deux fois', async () => {
    const id = await book(patient, slots[0]!);
    const key = randomUUID();
    const first = await move(patient, id, slots[1]!, key);
    const again = await move(patient, id, slots[1]!, key);
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    const { rows } = await ctx.c.pool.query(`SELECT count(*)::int AS n FROM appointments`);
    expect(rows[0].n).toBe(2);
  });

  it('créneau pris : 409 avec des alternatives, et le rendez-vous d’origine est intact', async () => {
    const id = await book(patient, slots[0]!);
    const other = await registerPatient(ctx.app, { firstName: 'Youssef' });
    expect((await req(other, 'POST', '/appointments', { slotId: slots[1], appointmentTypeId: typeId, idempotencyKey: randomUUID() })).statusCode).toBe(201);
    const res = await move(patient, id, slots[1]!);
    expect(res.statusCode).toBe(409);
    expect(res.json().alternatives.length).toBeGreaterThan(0);
    const { rows } = await ctx.c.pool.query(`SELECT status FROM appointments WHERE id = $1`, [id]);
    expect(rows[0].status).toBe('confirmed');
  });

  it('refusé : même créneau, autre médecin, rendez-vous déjà annulé ; un patient ne déplace pas celui d’un autre (404)', async () => {
    const id = await book(patient, slots[0]!);
    expect((await move(patient, id, slots[0]!)).json().code).toBe('SAME_SLOT');

    const otherDoctor = await seedDoctor(ctx.c.pool);
    const [elsewhere] = await seedSlots(ctx.c.pool, otherDoctor, tomorrowAt10(), 1);
    const res = await move(secretary, id, elsewhere!);
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('OTHER_DOCTOR');

    const stranger = await registerPatient(ctx.app, { firstName: 'Youssef' });
    expect((await move(stranger, id, slots[1]!)).statusCode).toBe(404);

    expect((await req(patient, 'POST', `/appointments/${id}/cancel`)).statusCode).toBe(200);
    const cancelled = await move(patient, id, slots[1]!);
    expect(cancelled.statusCode).toBe(422);
    expect(cancelled.json().code).toBe('NOT_RESCHEDULABLE');
  });
});
