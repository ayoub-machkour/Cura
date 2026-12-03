/**
 * Session des applications natives (/auth/native/*) : jetons dans la réponse, aucun cookie,
 * Bearer sans CSRF, rotation et détection de vol identiques au navigateur.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { as, createTestContext, PASSWORD, resetState, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => resetState(ctx));

const account = (email = 'amina@mail.ma') => ({
  email,
  password: PASSWORD,
  firstName: 'Amina',
  lastName: 'El Amrani',
  birthDate: '1990-04-12',
  sex: 'F',
  phone: '+212612345678',
});
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, payload: payload as object, headers });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('session native', () => {
  it('inscription : jetons dans la réponse, AUCUN cookie posé', async () => {
    const res = await post('/auth/native/register', account());
    expect(res.statusCode).toBe(201);
    expect(res.headers['set-cookie']).toBeUndefined();
    const body = res.json();
    expect(body.user).toMatchObject({ email: 'amina@mail.ma', role: 'patient' });
    expect(body.refreshToken).toEqual(expect.any(String));
    // Le jeton d'accès expire avant le jeton de renouvellement.
    expect(Date.parse(body.accessTokenExpiresAt)).toBeLessThan(Date.parse(body.refreshTokenExpiresAt));
  });

  it('connexion puis appels authentifiés en Bearer, sans CSRF même pour une écriture', async () => {
    await post('/auth/native/register', account());
    const login = await post('/auth/native/login', { email: 'amina@mail.ma', password: PASSWORD });
    expect(login.statusCode).toBe(200);
    const { accessToken } = login.json();

    const me = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(accessToken) });
    expect(me.json()).toMatchObject({ email: 'amina@mail.ma' });
    const write = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/me/push-tokens',
      headers: bearer(accessToken),
      payload: { token: 'ExponentPushToken[native-device-0001]', platform: 'android' },
    });
    expect(write.statusCode).toBe(200);
  });

  it('mauvais mot de passe → 401 explicite (mêmes règles que le navigateur)', async () => {
    await post('/auth/native/register', account());
    const res = await post('/auth/native/login', { email: 'amina@mail.ma', password: 'mauvais-mot-de-passe' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('INVALID_CREDENTIALS');
  });

  it('renouvellement : nouveaux jetons, l’ancien jeton de renouvellement ne sert plus', async () => {
    const { refreshToken } = (await post('/auth/native/register', account())).json();
    const renewed = await post('/auth/native/refresh', { refreshToken });
    expect(renewed.statusCode).toBe(200);
    const next = renewed.json();
    expect(next.refreshToken).not.toBe(refreshToken);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(next.accessToken) })).statusCode).toBe(200);
    expect((await post('/auth/native/refresh', { refreshToken })).statusCode).toBe(401);
  });

  it('jeton volé et réutilisé → tout l’appareil est déconnecté (y compris le jeton légitime)', async () => {
    const { refreshToken: stolen } = (await post('/auth/native/register', account())).json();
    const legit = (await post('/auth/native/refresh', { refreshToken: stolen })).json().refreshToken;
    // Au-delà de la tolérance de rotation (doubles requêtes réseau légitimes).
    await ctx.c.pool.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '1 minute' WHERE revoked_reason = 'rotated'`);

    expect((await post('/auth/native/refresh', { refreshToken: stolen })).statusCode).toBe(401);
    expect((await post('/auth/native/refresh', { refreshToken: legit })).statusCode).toBe(401);
  });

  it('déconnexion : le jeton de renouvellement est révoqué ; idempotente', async () => {
    const { refreshToken } = (await post('/auth/native/register', account())).json();
    expect((await post('/auth/native/logout', { refreshToken })).statusCode).toBe(204);
    expect((await post('/auth/native/logout', { refreshToken })).statusCode).toBe(204);
    expect((await post('/auth/native/refresh', { refreshToken })).statusCode).toBe(401);
  });

  it('jeton de renouvellement absent, trop court ou inventé → 400 / 401, jamais 500', async () => {
    expect((await post('/auth/native/refresh', {})).statusCode).toBe(400);
    expect((await post('/auth/native/refresh', { refreshToken: 'court' })).statusCode).toBe(400);
    expect((await post('/auth/native/refresh', { refreshToken: 'x'.repeat(64) })).statusCode).toBe(401);
  });

  it('compte désactivé : plus de renouvellement possible', async () => {
    const session = (await post('/auth/native/register', account())).json();
    await ctx.c.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [session.user.id]);
    expect((await post('/auth/native/refresh', { refreshToken: session.refreshToken })).statusCode).toBe(401);
  });

  it('activation avec le code du cabinet : retrouve son dossier', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    const patient = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/patients',
        headers: as(secretary),
        payload: { firstName: 'Omar', lastName: 'Tazi', birthDate: '1960-01-30', phone: '+212612000104' },
      })
    ).json();
    const { code } = (await ctx.app.inject({ method: 'POST', url: `/api/v1/patients/${patient.id}/invitations`, headers: as(secretary) })).json();

    const res = await post('/auth/native/claim', { code, birthDate: '1960-01-30', email: 'omar@mail.ma', password: PASSWORD });
    expect(res.statusCode).toBe(201);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.json().user).toMatchObject({ role: 'patient', patientId: patient.id });
  });
});
