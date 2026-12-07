import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { as, createTestContext, login, PASSWORD, registerPatient, resetState, staffSession, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  ctx.email.sent.length = 0;
});

const NEW_PASSWORD = 'Nouveau-Mot-2030!';
const forgot = (email: string) => ctx.app.inject({ method: 'POST', url: '/api/v1/auth/password/forgot', payload: { email } });
const reset = (token: string, newPassword = NEW_PASSWORD) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/auth/password/reset', payload: { token, newPassword } });
const loginStatus = (email: string, password: string) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } }).then((r) => r.statusCode);

/** Attend l'email (envoyé sans faire attendre la réponse) et en extrait le jeton du lien. */
async function linkSentTo(email: string, count = 1): Promise<{ token: string; text: string; subject: string; html: string }> {
  await vi.waitFor(() => expect(ctx.email.sent.filter((m) => m.to === email)).toHaveLength(count));
  const message = ctx.email.sent.filter((m) => m.to === email).at(-1)!;
  const token = /\/mot-de-passe\/nouveau(?:\?lang=ar)?#([A-Za-z0-9_-]{32,})/.exec(message.text)?.[1];
  if (!token) throw new Error(`aucun lien dans : ${message.text}`);
  return { token, text: message.text, subject: message.subject, html: message.html };
}

describe('mot de passe oublié', () => {
  it('secrétariat : lien par email, nouveau mot de passe, toutes ses sessions fermées', async () => {
    const staff = await staffSession(ctx, 'secretary');
    const email = staff.user.email;
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: as(staff) })).statusCode).toBe(200);

    const res = await forgot(email.toUpperCase());
    expect(res.statusCode).toBe(204);
    const { token, text, subject } = await linkSentTo(email);
    expect(subject).toMatch(/choisir un nouveau mot de passe$/);
    expect(text).toContain('valable 30 minutes');
    expect(text).not.toContain('?lang=ar');

    expect((await reset(token)).statusCode).toBe(204);
    // Session ouverte avant : fermée (un voleur éventuel est mis dehors).
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: as(staff) })).statusCode).toBe(401);
    expect(await loginStatus(email, PASSWORD)).toBe(401);
    await login(ctx.app, email, NEW_PASSWORD);

    // Le lien ne sert qu'une fois.
    const again = await reset(token, 'Encore-Un-Autre-2030!');
    expect(again.statusCode).toBe(422);
    expect(again.json().code).toBe('RESET_LINK_INVALID');
  });

  it('même réponse pour un email inconnu, un compte désactivé : aucun email', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    await ctx.c.pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [secretary.user.id]);
    expect((await forgot('personne@cura.test')).statusCode).toBe(204);
    expect((await forgot(secretary.user.email)).statusCode).toBe(204);
    await new Promise((r) => setTimeout(r, 200));
    expect(ctx.email.sent).toHaveLength(0);
  });

  it('patient en darija : email en arabe, lien vers la page en arabe', async () => {
    const patient = await registerPatient(ctx.app);
    await ctx.c.pool.query(`UPDATE users SET locale = 'ar' WHERE id = $1`, [patient.user.id]);
    await forgot(patient.user.email);
    const { text, subject, html } = await linkSentTo(patient.user.email);
    expect(subject).toBe('تبديل كلمة السر ديالك');
    expect(text).toContain('?lang=ar#');
    // Hors lien, aucun mot en lettres latines (lecture de droite à gauche sans mélange).
    expect(text.replace(/https?:\/\/\S+/g, '')).not.toMatch(/[A-Za-z]/);
    expect(html).toContain('dir="rtl"');
  });

  it('un nouveau lien remplace l’ancien ; pas deux emails en moins d’une minute', async () => {
    const s = await staffSession(ctx, 'secretary');
    await forgot(s.user.email);
    const first = await linkSentTo(s.user.email);
    await forgot(s.user.email);
    await new Promise((r) => setTimeout(r, 200));
    expect(ctx.email.sent).toHaveLength(1);

    await ctx.c.pool.query(`UPDATE password_reset_tokens SET created_at = created_at - interval '2 minutes'`);
    await forgot(s.user.email);
    const second = await linkSentTo(s.user.email, 2);
    expect(second.token).not.toBe(first.token);
    expect((await reset(first.token)).statusCode).toBe(422);
    expect((await reset(second.token)).statusCode).toBe(204);
  });

  it('lien expiré refusé ; un compte verrouillé (trop d’essais) est débloqué par le nouveau mot de passe', async () => {
    const s = await staffSession(ctx, 'secretary');
    await forgot(s.user.email);
    const { token } = await linkSentTo(s.user.email);
    await ctx.c.pool.query(`UPDATE password_reset_tokens SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'`);
    expect((await reset(token)).statusCode).toBe(422);

    await ctx.c.pool.query(`UPDATE password_reset_tokens SET created_at = now() - interval '2 hours'`);
    for (let i = 0; i < 5; i++) await loginStatus(s.user.email, `faux-${i}`);
    expect(await loginStatus(s.user.email, PASSWORD)).toBe(401); // verrouillé
    await forgot(s.user.email);
    const fresh = await linkSentTo(s.user.email, 2);
    expect((await reset(fresh.token)).statusCode).toBe(204);
    expect(await loginStatus(s.user.email, NEW_PASSWORD)).toBe(200);
  });

  it('valide le nouveau mot de passe (même règle que partout)', async () => {
    const res = await reset('x'.repeat(43), 'court');
    expect(res.statusCode).toBe(400);
  });
});
