/**
 * Enregistrement des appareils pour les notifications push.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, registerPatient, resetState, type Session, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
let patient: Session;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  patient = await registerPatient(ctx.app);
});

const token = (n: number | string) => `ExponentPushToken[device-${n}-abcdefgh]`;
const register = (s: Session, t: string, platform = 'android') =>
  ctx.app.inject({ method: 'PUT', url: '/api/v1/me/push-tokens', headers: as(s), payload: { token: t, platform } });
const list = (s: Session) => ctx.app.inject({ method: 'GET', url: '/api/v1/me/push-tokens', headers: as(s) });
const unregister = (s: Session, t: string) => ctx.app.inject({ method: 'POST', url: '/api/v1/me/push-tokens/unregister', headers: as(s), payload: { token: t } });

describe('appareils de notification', () => {
  it('enregistrement idempotent (l’app le refait à chaque ouverture) : un seul appareil', async () => {
    const first = await register(patient, token(1));
    const again = await register(patient, token(1), 'android');
    expect(first.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    expect((await list(patient)).json().data).toHaveLength(1);
    expect(first.json()).not.toHaveProperty('token'); // le jeton n'est jamais renvoyé
  });

  it('un téléphone qui change de compte est réattribué au nouveau compte', async () => {
    await register(patient, token('shared'));
    const other = await registerPatient(ctx.app);
    await register(other, token('shared'));
    expect((await list(patient)).json().data).toHaveLength(0);
    expect((await list(other)).json().data).toHaveLength(1);
  });

  it('au-delà de 10 appareils, les plus anciens sont retirés', async () => {
    for (let i = 0; i < 12; i++) await register(patient, token(i));
    const { rows } = await ctx.c.pool.query(`SELECT token FROM push_tokens ORDER BY last_seen_at`);
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.token)).not.toContain(token(0));
  });

  it('désinscription (déconnexion) : 204, même pour un jeton inconnu ; le jeton d’un autre compte n’est pas touché', async () => {
    await register(patient, token(1));
    const other = await registerPatient(ctx.app);
    await register(other, token(2));
    expect((await unregister(patient, token(2))).statusCode).toBe(204);
    expect((await list(other)).json().data).toHaveLength(1);
    expect((await unregister(patient, token(1))).statusCode).toBe(204);
    expect((await list(patient)).json().data).toHaveLength(0);
  });

  it('400 : jeton qui n’est pas un jeton Expo, plateforme inconnue ; 401 sans session', async () => {
    expect((await register(patient, 'not-a-token')).statusCode).toBe(400);
    expect((await register(patient, 'ExponentPushToken[<script>]')).statusCode).toBe(400);
    expect((await register(patient, token(1), 'windows')).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/me/push-tokens' })).statusCode).toBe(401);
  });

  it('la base refuse aussi un jeton mal formé écrit en contournant l’API', async () => {
    await expect(
      ctx.c.pool.query(`INSERT INTO push_tokens (user_id, token, platform) VALUES ($1, 'bad', 'ios')`, [patient.user.id]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'ck_push_tokens_format' });
  });

  it('le personnel peut aussi enregistrer un appareil (notifications futures)', async () => {
    expect((await register(await staffSession(ctx, 'doctor', (await ctx.c.pool.query(
      `INSERT INTO doctors (first_name, last_name, specialty, registration_number) VALUES ('K', 'A', 'Médecine', 'RPUSH') RETURNING id`,
    )).rows[0].id), token('staff'))).statusCode).toBe(200);
  });
});
