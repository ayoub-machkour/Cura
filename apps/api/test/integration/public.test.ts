/**
 * Consultation SANS compte : un patient éloigné voit médecins, soins, prix et créneaux libres.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, registerPatient, resetState, seedDoctor, seedSlots, type TestContext, tomorrowAt10 } from './helpers';

let ctx: TestContext;
let doctorId: string;
let typeId: string;
let slots: string[];

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  doctorId = await seedDoctor(ctx.c.pool);
  // Cabinet à un médecin titulaire : c'est lui que les patients voient et réservent.
  await ctx.c.pool.query('UPDATE doctors SET is_titular = true WHERE id = $1', [doctorId]);
  const insertType = (code: string, label: string, doctor: string | null, online = true, active = true) =>
    ctx.c.pool.query(
      `INSERT INTO appointment_types (code, label, duration_minutes, color_hex, default_price_cents, doctor_id, bookable_online, is_active)
       VALUES ($1, $2, 20, '#2563EB', 25000, $3, $4, $5) RETURNING id`,
      [code, label, doctor, online, active],
    );
  typeId = (await insertType('PREMIERE', 'Première consultation', null)).rows[0].id;
  await insertType('DETARTRAGE', 'Détartrage', doctorId);
  await insertType('CABINET', 'Au cabinet seulement', doctorId, false);
  await insertType('ANCIEN', 'Ancien soin', doctorId, true, false);
  slots = await seedSlots(ctx.c.pool, doctorId, tomorrowAt10(), 5);
});

const get = (url: string) => ctx.app.inject({ method: 'GET', url: `/api/v1/public${url}` });
const range = () => `from=${encodeURIComponent(new Date().toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 3 * 86_400_000).toISOString())}`;

describe('sans compte', () => {
  it('seul le médecin titulaire est proposé aux patients (pas un remplaçant)', async () => {
    await seedDoctor(ctx.c.pool); // médecin non titulaire (ex. remplaçant)
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/public/doctors' });
    expect(res.json().data.map((d: { id: string }) => d.id)).toEqual([doctorId]);
  });

  it('liste des médecins : sans numéro d’inscription ni donnée interne', async () => {
    const res = await get('/doctors');
    expect(res.statusCode).toBe(200);
    // Le fuseau du cabinet est public : l'application affiche les heures dans ce fuseau.
    expect(res.json().data[0]).toEqual({ id: doctorId, firstName: 'Karim', lastName: 'Alaoui', specialty: 'Médecine générale', timezone: expect.any(String) });
  });

  it('soins réservables en ligne avec leur prix (ni les soins internes, ni les inactifs)', async () => {
    const res = await get(`/doctors/${doctorId}/services`);
    expect(res.json().data.map((s: { label: string; priceCents: number }) => [s.label, s.priceCents])).toEqual([
      ['Première consultation', 25000],
      ['Détartrage', 25000],
    ]);
  });

  it('créneaux libres, sans les créneaux déjà pris', async () => {
    const patient = await registerPatient(ctx.app);
    await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', headers: as(patient), payload: { slotId: slots[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
    const res = await get(`/doctors/${doctorId}/slots?${range()}`);
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((s: { id: string }) => s.id);
    expect(ids).toHaveLength(4);
    expect(ids).not.toContain(slots[0]);
    expect(res.body).not.toContain(patient.user.patientId!); // aucune donnée personnelle
  });

  it('pagination : services et créneaux par pages, sans doublon', async () => {
    const p1 = (await get(`/doctors/${doctorId}/slots?${range()}&limit=2`)).json();
    const p2 = (await get(`/doctors/${doctorId}/slots?${range()}&limit=2&cursor=${p1.page.nextCursor}`)).json();
    const p3 = (await get(`/doctors/${doctorId}/slots?${range()}&limit=2&cursor=${p2.page.nextCursor}`)).json();
    const all = [...p1.data, ...p2.data, ...p3.data].map((s: { id: string }) => s.id);
    expect(all).toEqual(slots);
    expect(p3.page.hasMore).toBe(false);

    const s1 = (await get(`/doctors/${doctorId}/services?limit=1`)).json();
    const s2 = (await get(`/doctors/${doctorId}/services?limit=1&cursor=${s1.page.nextCursor}`)).json();
    expect([s1.data[0].label, s2.data[0].label]).toEqual(['Première consultation', 'Détartrage']);
    expect(s2.page.hasMore).toBe(false);
  });

  it('médecin inconnu ou inactif → 404 ; paramètres invalides → 400', async () => {
    expect((await get(`/doctors/${randomUUID()}/slots?${range()}`)).statusCode).toBe(404);
    await ctx.c.pool.query(`UPDATE doctors SET is_active = false WHERE id = $1`, [doctorId]);
    expect((await get(`/doctors/${doctorId}/services`)).statusCode).toBe(404);
    expect((await get(`/doctors/not-a-uuid/slots?${range()}`)).statusCode).toBe(400);
    expect((await get('/doctors?limit=1000')).statusCode).toBe(400);
  });

  it('réserver exige toujours un compte (401)', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/appointments', payload: { slotId: slots[0], appointmentTypeId: typeId, idempotencyKey: randomUUID() } });
    expect(res.statusCode).toBe(401);
  });

  it('limitation de débit dédiée aux routes publiques', async () => {
    const limited = await createTestContext({ RATE_LIMIT_PUBLIC_MAX: '3', REDIS_KEY_PREFIX: 'cura-test-pub:' });
    try {
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push((await limited.app.inject({ method: 'GET', url: '/api/v1/public/doctors' })).statusCode);
      expect(statuses).toEqual([200, 200, 200, 429]);
    } finally {
      await limited.close();
    }
  });
});
