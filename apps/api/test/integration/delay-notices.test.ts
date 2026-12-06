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
      title: 'Le médecin a pris du retard',
      body: 'Amina, une consultation dure plus longtemps que prévu chez Dr Alaoui. Toutes nos excuses pour l’attente.',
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
});
