/**
 * Installation du cabinet (premier lancement) et nom du cabinet.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, login, resetState, staffSession, type TestContext } from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => resetState(ctx));

const DOCTOR = {
  firstName: 'Salma',
  lastName: 'Bennani',
  specialty: 'Médecine générale',
  registrationNumber: 'CNOM-4521',
  timezone: 'Africa/Casablanca',
  email: 'Dr.Bennani@Cabinet.ma',
  password: 'un-mot-de-passe-solide',
};
const PRACTICE = { name: 'Cabinet Bennani', address: '12 rue des Orangers', city: 'Rabat', phone: '+212537000000' };

const status = async () => (await ctx.app.inject({ method: 'GET', url: '/api/v1/setup/status' })).json().installed as boolean;
const install = (setupCode: string, body: object = {}) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupCode, practice: PRACTICE, doctor: DOCTOR, ...body } });

describe('installation du cabinet', () => {
  it('code des journaux → cabinet nommé, médecin titulaire et son compte, adresse publique ; puis fermé', async () => {
    expect(await status()).toBe(false);
    const code = (await ctx.c.services.practice.issueSetupCode())!;
    expect(code).toMatch(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);

    // Saisi en minuscules, sans tirets : accepté tel quel.
    const res = await install(code.replace(/-/g, '').toLowerCase());
    expect(res.statusCode).toBe(201);
    expect(await status()).toBe(true);

    // Le médecin se connecte avec l'email (normalisé) et le mot de passe choisis ; il est le titulaire.
    const doctor = await login(ctx.app, 'dr.bennani@cabinet.ma', DOCTOR.password);
    expect(doctor.user.role).toBe('doctor');
    const doctors = (await ctx.app.inject({ method: 'GET', url: '/api/v1/doctors', headers: as(doctor) })).json().data;
    expect(doctors).toEqual([expect.objectContaining({ lastName: 'Bennani', isTitular: true, timezone: 'Africa/Casablanca' })]);
    const profile = (await ctx.app.inject({ method: 'GET', url: `/api/v1/public/doctors/${doctors[0].id}/profile` })).json();
    expect(profile.cabinet).toMatchObject({ address: PRACTICE.address, city: 'Rabat', phone: PRACTICE.phone });
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/practice', headers: as(doctor) })).json()).toEqual({ name: 'Cabinet Bennani' });
    expect(await ctx.c.services.practice.name()).toBe('Cabinet Bennani');

    // Plus de code valable, plus d'installation possible, même avec l'ancien code.
    const { rows } = await ctx.c.pool.query(`SELECT setup_code_hash FROM practice`);
    expect(rows[0].setup_code_hash).toBeNull();
    expect((await install(code)).statusCode).toBe(409);
    expect(await ctx.c.services.practice.issueSetupCode()).toBeNull();
  });

  it('code faux ou ancien code (redémarrage) → 403, rien n’est créé', async () => {
    const first = (await ctx.c.services.practice.issueSetupCode())!;
    await ctx.c.services.practice.issueSetupCode(); // nouveau démarrage : nouveau code
    const wrong = await install(first);
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json().code).toBe('INVALID_SETUP_CODE');
    expect((await install('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')).statusCode).toBe(403);
    const { rows } = await ctx.c.pool.query(`SELECT (SELECT count(*) FROM doctors)::int AS d, (SELECT count(*) FROM users)::int AS u`);
    expect(rows[0]).toEqual({ d: 0, u: 0 });
    expect(await status()).toBe(false);
  });

  it('aucun code tiré (serveur jamais démarré) → 403 ; données invalides → 400', async () => {
    expect((await install('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')).statusCode).toBe(403);
    const code = (await ctx.c.services.practice.issueSetupCode())!;
    expect((await install(code, { practice: { ...PRACTICE, name: '<b>X</b>' } })).statusCode).toBe(400);
    expect((await install(code, { doctor: { ...DOCTOR, password: 'court' } })).statusCode).toBe(400);
    expect((await install(code, { practice: { ...PRACTICE, phone: '0600' } })).statusCode).toBe(400);
  });

  it('installation antérieure (compte créé en ligne de commande) : déjà installé, pas de code', async () => {
    await staffSession(ctx, 'admin');
    expect(await status()).toBe(true);
    expect(await ctx.c.services.practice.issueSetupCode()).toBeNull();
    expect((await install('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')).statusCode).toBe(409);
  });
});

describe('nom du cabinet', () => {
  it('renommé par l’admin ou le titulaire ; ni la secrétaire ni un remplaçant ; lu par toute l’équipe', async () => {
    const admin = await staffSession(ctx, 'admin');
    const secretary = await staffSession(ctx, 'secretary');
    const put = (s: Parameters<typeof as>[0], name: string) =>
      ctx.app.inject({ method: 'PUT', url: '/api/v1/practice', headers: as(s), payload: { name } });

    expect((await put(admin, '  Cabinet Atlas  ')).json()).toEqual({ name: 'Cabinet Atlas' });
    expect((await put(secretary, 'Autre')).statusCode).toBe(403);
    expect((await put(admin, 'X')).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/practice', headers: as(secretary) })).json()).toEqual({ name: 'Cabinet Atlas' });
    expect(await ctx.c.services.practice.name()).toBe('Cabinet Atlas');

    const doctors = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/doctors',
      headers: as(admin),
      payload: { firstName: 'Omar', lastName: 'Tazi', specialty: 'Pédiatrie', registrationNumber: 'CNOM-1', timezone: 'UTC' },
    });
    const titular = await staffSession(ctx, 'doctor', doctors.json().id);
    expect((await put(titular, 'Cabinet Tazi')).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/practice' })).statusCode).toBe(401);
  });
});
