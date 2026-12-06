/**
 * Centre de notifications : chaque action d'un patient prévient le cabinet, chaque action du cabinet
 * prévient le patient (et les proches qui gèrent son dossier). Historique paginé, lu / non lu par personne.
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
  tomorrowAt10,
} from './helpers';

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let slots: string[];
let secretary: Session;
let doctor: Session;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool);
  typeId = await seedAppointmentType(ctx.c.pool);
  slots = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 8);
  secretary = await staffSession(ctx, 'secretary');
  doctor = await staffSession(ctx, 'doctor', doctorId);
});

const get = (url: string, s: Session) => ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: as(s) });
const post = (url: string, s: Session, payload: object = {}) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: as(s), payload });
const book = async (s: Session, slot: string, extra: Record<string, unknown> = {}) => {
  const res = await post('/appointments', s, { slotId: slot, appointmentTypeId: typeId, idempotencyKey: randomUUID(), ...extra });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
};
const kinds = async (s: Session) => ((await get('/notifications', s)).json().data as { kind: string }[]).map((n) => n.kind);
const unread = async (s: Session) => (await get('/notifications/unread-count', s)).json().count as number;

describe('qui est prévenu de quoi', () => {
  it('le patient réserve, confirme puis annule : le cabinet est prévenu de tout, le patient de rien', async () => {
    const amina = await registerPatient(ctx.app, { firstName: 'Amina' });
    const id = await book(amina, slots[0]!);
    // Réservé par le patient : déjà confirmé. On le remet « à confirmer » pour tester la confirmation.
    await ctx.c.pool.query(`UPDATE appointments SET status = 'scheduled' WHERE id = $1`, [id]);
    expect((await post(`/appointments/${id}/confirm`, amina)).statusCode).toBe(200);
    expect((await post(`/appointments/${id}/cancel`, amina)).statusCode).toBe(200);

    expect(await kinds(secretary)).toEqual(['cancelled_by_patient', 'confirmed_by_patient', 'booked_online']);
    expect(await kinds(doctor)).toHaveLength(3);
    expect(await kinds(amina)).toEqual([]);

    const latest = (await get('/notifications?limit=1', secretary)).json().data[0];
    expect(latest).toMatchObject({
      kind: 'cancelled_by_patient',
      read: false,
      patient: { id: amina.user.patientId, firstName: 'Amina' },
      doctorId,
      appointmentId: id,
      appointmentTypeId: typeId,
      startsAt: expect.any(String),
    });
  });

  it('le cabinet réserve, fixe un contrôle, annule : le patient ET le proche qui gère son dossier sont prévenus', async () => {
    const papa = await registerPatient(ctx.app, { firstName: 'Youssef' });
    const yasmine = (
      await post('/me/family', papa, { firstName: 'Yasmine', lastName: 'Amrani', birthDate: '2016-05-10', relationship: 'child' })
    ).json().patient.id;
    const stranger = await registerPatient(ctx.app);

    const first = await book(secretary, slots[0]!, { patientId: yasmine });
    await ctx.c.pool.query(
      `UPDATE appointments SET status = 'completed', checked_in_at = now(), consultation_started_at = now(), completed_at = now() WHERE id = $1`,
      [first],
    );
    await book(doctor, slots[1]!, { patientId: yasmine, followUpOfId: first });
    const other = await book(secretary, slots[2]!, { patientId: yasmine });
    expect((await post(`/appointments/${other}/cancel`, secretary)).statusCode).toBe(200);

    const forPapa = (await get('/notifications', papa)).json().data;
    expect(forPapa.map((n: { kind: string }) => n.kind)).toEqual(['cancelled_by_cabinet', 'booked_by_cabinet', 'follow_up_scheduled', 'booked_by_cabinet']);
    expect(forPapa[0].patient.firstName).toBe('Yasmine');
    expect(await kinds(stranger)).toEqual([]);
    // Le cabinet n'est pas prévenu de ses propres actions (seulement de l'ajout de Yasmine par son papa).
    expect(await kinds(secretary)).toEqual(['family_member_added']);
  });

  it('patient venu sans rendez-vous : déjà au cabinet, aucune notification', async () => {
    const amina = await registerPatient(ctx.app);
    const res = await post('/walk-ins', secretary, { patientId: amina.user.patientId, doctorId, appointmentTypeId: typeId });
    expect(res.statusCode).toBe(201);
    expect(await kinds(amina)).toEqual([]);
    expect(await kinds(secretary)).toEqual([]);
  });
});

describe('lu / non lu, historique', () => {
  it('chacun son état de lecture ; « tout lu » ; pagination par curseur ; filtre non lues', async () => {
    for (let i = 0; i < 3; i++) await book(await registerPatient(ctx.app), slots[i]!);
    expect(await unread(secretary)).toBe(3);
    expect(await unread(doctor)).toBe(3);

    const [newest] = (await get('/notifications', secretary)).json().data;
    expect((await post(`/notifications/${newest.id}/read`, secretary)).statusCode).toBe(204);
    expect((await post(`/notifications/${newest.id}/read`, secretary)).statusCode).toBe(204); // idempotent
    expect(await unread(secretary)).toBe(2);
    expect(await unread(doctor)).toBe(3); // la lecture de la secrétaire ne vaut pas pour le médecin

    const unreadOnly = (await get('/notifications?unread=true', secretary)).json().data;
    expect(unreadOnly.map((n: { id: string }) => n.id)).not.toContain(newest.id);

    const page1 = (await get('/notifications?limit=2', secretary)).json();
    expect(page1.data).toHaveLength(2);
    const page2 = (await get(`/notifications?limit=2&cursor=${page1.page.nextCursor}`, secretary)).json();
    expect(page2.data).toHaveLength(1);
    expect(page2.page.hasMore).toBe(false);

    expect((await post('/notifications/read-all', secretary)).statusCode).toBe(204);
    expect(await unread(secretary)).toBe(0);
    expect((await get('/notifications', secretary)).json().data.every((n: { read: boolean }) => n.read)).toBe(true);

    // Une nouvelle notification après « tout lu » est bien non lue.
    await book(await registerPatient(ctx.app), slots[3]!);
    expect(await unread(secretary)).toBe(1);
  });

  it('hors périmètre → 404 (rien n’est révélé) ; identifiant ou curseur forgé → 400 ; sans session → 401', async () => {
    const amina = await registerPatient(ctx.app);
    await book(amina, slots[0]!);
    const [cabinetNotif] = (await get('/notifications', secretary)).json().data;
    expect((await post(`/notifications/${cabinetNotif.id}/read`, amina)).statusCode).toBe(404);
    expect((await post('/notifications/999999/read', secretary)).statusCode).toBe(404);
    expect((await post('/notifications/abc/read', secretary)).statusCode).toBe(400);
    expect((await get('/notifications?cursor=forged', secretary)).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/notifications' })).statusCode).toBe(401);
  });

  it('rejouer un événement ne crée pas de doublon', async () => {
    const amina = await registerPatient(ctx.app);
    await book(amina, slots[0]!);
    const { rows } = await ctx.c.pool.query(`SELECT * FROM notifications`);
    const n = rows[0];
    await ctx.c.pool.query(
      `INSERT INTO notifications (audience, kind, doctor_id, patient_id, appointment_id, source_event_id)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT ON CONSTRAINT uq_notifications_event DO NOTHING`,
      [n.audience, n.kind, n.doctor_id, n.patient_id, n.appointment_id, n.source_event_id],
    );
    expect((await ctx.c.pool.query(`SELECT count(*)::int AS c FROM notifications`)).rows[0].c).toBe(1);
  });
});
