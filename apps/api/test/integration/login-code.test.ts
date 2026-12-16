import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COOKIE } from '../../src/http/cookies';
import {
  as,
  cookiesOf,
  createTestContext,
  FAST_HASHER,
  login,
  PASSWORD,
  registerPatient,
  resetState,
  takeLoginCode,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ctx.email.sent.length = 0;
});

async function secretary(): Promise<string> {
  const email = `accueil-${randomUUID().slice(0, 8)}@cura.test`;
  await ctx.c.repositories.auth.createUser({ email, passwordHash: await FAST_HASHER.hash(PASSWORD), role: 'secretary' });
  return email;
}

const passwordStep = (email: string, cookie?: string) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: PASSWORD }, headers: cookie ? { cookie } : {} });
const verify = (challengeId: string, code: string, trustDevice = false, cookie?: string) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login/verify',
    payload: { challengeId, code, trustDevice },
    headers: cookie ? { cookie } : {},
  });
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

describe('code de connexion du personnel', () => {
  it('mot de passe correct : pas de session, un code par email ; le bon code ouvre la session, une seule fois', async () => {
    const email = await secretary();
    const res = await passwordStep(email);
    expect(res.statusCode).toBe(200);
    const challenge = res.json();
    expect(challenge).toMatchObject({ codeRequired: true, emailHint: `a•••••@cura.test`, expiresInMinutes: 10 });
    expect(res.cookies.find((c) => c.name === COOKIE.access)).toBeUndefined();

    const message = ctx.email.sent.at(-1)!;
    expect(message.to).toBe(email);
    expect(message.text).toContain('Quelqu’un connaît votre mot de passe');
    const code = takeLoginCode(ctx.email, email);
    expect(message.text).toContain(code);

    const bad = await verify(challenge.challengeId, wrong(code));
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ code: 'INVALID_LOGIN_CODE', message: 'Code incorrect. Encore 4 essais.' });

    const ok = await verify(challenge.challengeId, `${code.slice(0, 3)} ${code.slice(3)}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.email).toBe(email);
    const session = { user: ok.json().user, csrf: ok.json().csrfToken, cookies: cookiesOf(ok) };
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: as(session) })).statusCode).toBe(200);
    // Pas d'ordinateur de confiance demandé : pas de cookie.
    expect(ok.cookies.find((c) => c.name === COOKIE.device)).toBeUndefined();

    const reused = await verify(challenge.challengeId, code);
    expect(reused.json().code).toBe('LOGIN_CODE_EXPIRED');
  });

  it('5 codes faux : le défi ne sert plus, même avec le bon code', async () => {
    const email = await secretary();
    const { challengeId } = (await passwordStep(email)).json();
    const code = takeLoginCode(ctx.email, email);
    for (let i = 0; i < 4; i++) expect((await verify(challengeId, wrong(code))).json().code).toBe('INVALID_LOGIN_CODE');
    const fifth = await verify(challengeId, wrong(code));
    expect(fifth.json()).toMatchObject({ code: 'LOGIN_CODE_EXPIRED' });
    expect(fifth.json().message).toMatch(/^5 codes incorrects/);
    expect((await verify(challengeId, code)).json().code).toBe('LOGIN_CODE_EXPIRED');
  });

  it('code expiré (10 minutes) refusé', async () => {
    const email = await secretary();
    const { challengeId } = (await passwordStep(email)).json();
    const code = takeLoginCode(ctx.email, email);
    await ctx.c.pool.query(`UPDATE login_challenges SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes'`);
    expect((await verify(challengeId, code)).json().code).toBe('LOGIN_CODE_EXPIRED');
  });

  it('compte verrouillé par des échecs venus d’ailleurs : l’ordinateur de confiance entre quand même avec le bon mot de passe', async () => {
    const email = await secretary();
    const { challengeId } = (await passwordStep(email)).json();
    const device = (await verify(challengeId, takeLoginCode(ctx.email, email), true)).cookies.find((c) => c.name === COOKIE.device)!;
    const cookie = `${COOKIE.device}=${device.value}`;

    // Quelqu'un qui connaît l'email essaie 5 mauvais mots de passe depuis un autre poste.
    for (let i = 0; i < 5; i++) {
      await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: `mauvais-${i}-xxxxxx` } });
    }
    expect((await passwordStep(email)).json().code).toBe('ACCOUNT_LOCKED');

    const trusted = await passwordStep(email, cookie);
    expect(trusted.statusCode).toBe(200);
    expect(trusted.json().user.email).toBe(email);
    // Un mauvais mot de passe sur le poste de confiance reste refusé.
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'mauvais-mot-de-passe' },
      headers: { cookie },
    });
    expect(bad.json().code).toBe('INVALID_CREDENTIALS');
  });

  it('pendant un verrou, un mauvais mot de passe sur l’ordinateur de confiance lui retire la confiance', async () => {
    const email = await secretary();
    const { challengeId } = (await passwordStep(email)).json();
    const device = (await verify(challengeId, takeLoginCode(ctx.email, email), true)).cookies.find((c) => c.name === COOKIE.device)!;
    const cookie = `${COOKIE.device}=${device.value}`;
    for (let i = 0; i < 5; i++) {
      await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: `mauvais-${i}-xxxxxx` } });
    }
    const guess = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'essai-sur-le-poste' },
      headers: { cookie },
    });
    expect(guess.json().code).toBe('INVALID_CREDENTIALS');
    // Plus de passe-droit : même le bon mot de passe attend la fin du verrou.
    expect((await passwordStep(email, cookie)).json().code).toBe('ACCOUNT_LOCKED');
  });

  it('ordinateur de confiance : plus de code sur ce poste pour ce compte, jusqu’au changement de mot de passe', async () => {
    const email = await secretary();
    const other = await secretary();
    const { challengeId } = (await passwordStep(email)).json();
    const ok = await verify(challengeId, takeLoginCode(ctx.email, email), true);
    const device = ok.cookies.find((c) => c.name === COOKIE.device)!;
    expect(device).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/v1/auth' });
    const cookie = `${COOKIE.device}=${device.value}`;

    const again = await passwordStep(email, cookie);
    expect(again.json().user.email).toBe(email);
    expect(ctx.email.sent).toHaveLength(0);
    // Un autre compte sur le même poste : son propre code (la confiance est par compte).
    expect((await passwordStep(other, cookie)).json().codeRequired).toBe(true);
    takeLoginCode(ctx.email, other);
    // Sans le cookie (autre ordinateur) : code.
    expect((await passwordStep(email)).json().codeRequired).toBe(true);
    takeLoginCode(ctx.email, email);

    // Nouveau mot de passe : plus aucun poste de confiance.
    const session = { user: again.json().user, csrf: again.json().csrfToken, cookies: cookiesOf(again) };
    const changed = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/me/password',
      headers: as(session),
      payload: { currentPassword: PASSWORD, newPassword: 'Nouveau-Mot-2030!' },
    });
    expect(changed.statusCode).toBe(200);
    const after = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'Nouveau-Mot-2030!' },
      headers: { cookie },
    });
    expect(after.json().codeRequired).toBe(true);
  });

  it('renvoi du code : pas avant 30 s ; le nouveau code remplace l’ancien', async () => {
    const email = await secretary();
    const { challengeId } = (await passwordStep(email)).json();
    const first = takeLoginCode(ctx.email, email);
    const tooSoon = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login/resend', payload: { challengeId } });
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.json().code).toBe('LOGIN_CODE_RESEND_TOO_SOON');

    await ctx.c.pool.query(`UPDATE login_challenges SET last_sent_at = now() - interval '1 minute'`);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login/resend', payload: { challengeId } })).statusCode).toBe(204);
    const second = takeLoginCode(ctx.email, email);
    if (second !== first) expect((await verify(challengeId, first)).json().code).toBe('INVALID_LOGIN_CODE');
    expect((await verify(challengeId, second)).statusCode).toBe(200);
  });

  it('au plus 5 codes par heure et par compte (un mot de passe volé ne suffit pas pour deviner)', async () => {
    const email = await secretary();
    for (let i = 0; i < 5; i++) {
      expect((await passwordStep(email)).json().codeRequired).toBe(true);
      takeLoginCode(ctx.email, email);
    }
    const sixth = await passwordStep(email);
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().code).toBe('TOO_MANY_LOGIN_CODES');
  });

  it('email en panne : message clair (503), pas de session', async () => {
    const email = await secretary();
    ctx.email.failNext = 1;
    const res = await passwordStep(email);
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('LOGIN_CODE_EMAIL_FAILED');
  });

  it('patient : pas de code ; personnel sur l’application mobile : refusé avec une explication', async () => {
    const patient = await registerPatient(ctx.app);
    ctx.email.sent.length = 0;
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: patient.user.email, password: PASSWORD } });
    expect(res.json().user.role).toBe('patient');
    expect(ctx.email.sent).toHaveLength(0);

    const email = await secretary();
    const native = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/native/login', payload: { email, password: PASSWORD } });
    expect(native.statusCode).toBe(403);
    expect(native.json().code).toBe('STAFF_USE_CABINET_APP');
  });

  it('le helper de test passe par le code (connexion complète du personnel)', async () => {
    const email = await secretary();
    const session = await login(ctx.app, email);
    expect(session.user.role).toBe('secretary');
    expect(ctx.email.sent).toHaveLength(0);
  });
});

describe('double vérification désactivée (LOGIN_CODE_REQUIRED=false)', () => {
  it('session directe après le mot de passe', async () => {
    const off = await createTestContext({ LOGIN_CODE_REQUIRED: 'false' });
    try {
      const email = `accueil-${randomUUID().slice(0, 8)}@cura.test`;
      await off.c.repositories.auth.createUser({ email, passwordHash: await FAST_HASHER.hash(PASSWORD), role: 'secretary' });
      const res = await off.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: PASSWORD } });
      expect(res.json().user.email).toBe(email);
      expect(off.email.sent).toHaveLength(0);
    } finally {
      await off.close();
    }
  });
});
