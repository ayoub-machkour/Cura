/**
 * Matrice d'autorisation : CHAQUE route de l'API (lue dans la spécification générée, donc une
 * nouvelle route est couverte d'office) est attaquée
 *  - sans session : 401 (ou 403 CSRF), jamais une donnée ni une validation ;
 *  - par un stagiaire (lecture seule) : aucune écriture acceptée, hors liste blanche justifiée.
 * Une route qui oublie sa garde fait échouer ce test.
 */
import { randomUUID } from 'node:crypto';
import { addDays, localDate } from '@cura/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Clock } from '../../src/common/clock';
import { INTERN_SELF_WRITES } from '../../src/http/auth-guard';
import { as, createTestContext, login, PASSWORD, resetState, type Session, staffSession, type TestContext, titularSession } from './helpers';

const NOW = new Date('2030-06-20T08:00:00Z');
const clock: Clock = { now: () => NOW };
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** Routes publiques (sans compte), chacune protégée autrement (jeton du lien, débit limité…). */
const PUBLIC = new Set([
  'GET /api/v1/',
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  // Code de connexion : identifiant de défi aléatoire, 5 essais, débit limité.
  'POST /api/v1/auth/login/verify',
  'POST /api/v1/auth/login/resend',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/native/register',
  'POST /api/v1/auth/native/login',
  'POST /api/v1/auth/native/refresh',
  'POST /api/v1/auth/native/logout',
  // Mot de passe oublié : réponse identique pour tout email ; jeton aléatoire à usage unique.
  'POST /api/v1/auth/password/forgot',
  'POST /api/v1/auth/password/reset',
  'POST /api/v1/auth/claim',
  'POST /api/v1/auth/native/claim',
  'GET /api/v1/appointment-actions',
  'POST /api/v1/appointment-actions',
  // Installation du cabinet : code à usage unique affiché dans les journaux du serveur, fermée une fois installé.
  'GET /api/v1/setup/status',
  'POST /api/v1/setup',
]);
const isPublicPath = (path: string) => path.startsWith('/api/v1/public/') || path.startsWith('/health');

/** Écritures permises au stagiaire (liste de auth-guard) : ses préférences, jamais une donnée du cabinet. */
const INTERN_WRITES = new Set(
  [...INTERN_SELF_WRITES].flatMap((path) => {
    const spec = path.replace(/:(\w+)/g, '{$1}');
    return METHODS.map((m) => `${m.toUpperCase()} ${spec}`);
  }),
);

let ctx: TestContext;
let routes: { method: (typeof METHODS)[number]; path: string; url: string; publicSpec: boolean }[];
let intern: Session;

beforeAll(async () => {
  ctx = await createTestContext({}, { clock });
  await resetState(ctx);
  const spec = (await ctx.app.inject({ method: 'GET', url: '/docs/json' })).json() as {
    paths: Record<string, Partial<Record<(typeof METHODS)[number], { security?: unknown[] }>>>;
  };
  routes = Object.entries(spec.paths).flatMap(([path, ops]) =>
    METHODS.filter((m) => ops[m]).map((method) => ({
      method,
      path,
      url: path.replace(/\{[^}]+\}/g, randomUUID()),
      publicSpec: Array.isArray(ops[method]!.security) && ops[method]!.security!.length === 0,
    })),
  );

  // Cabinet minimal : le médecin titulaire (installation), qui crée un stagiaire.
  const { session: titular } = await titularSession(ctx);
  const today = localDate(NOW, 'Africa/Casablanca');
  const created = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/team/interns',
    headers: as(titular),
    payload: { firstName: 'Yassine', lastName: 'Idrissi', email: 'stagiaire@cabinet.ma', password: PASSWORD, startsOn: today, endsOn: addDays(today, 30) },
  });
  expect(created.statusCode).toBe(201);
  intern = await login(ctx.app, 'stagiaire@cabinet.ma');
});
afterAll(async () => ctx.close());

const key = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path}`;

describe('matrice d’autorisation (toutes les routes)', () => {
  it('la spécification couvre bien l’API (garde-fou du test lui-même)', () => {
    expect(routes.length).toBeGreaterThan(60);
  });

  it('les seules routes publiques sont celles prévues', () => {
    const declared = routes.filter((r) => r.publicSpec).map(key);
    const unexpected = declared.filter((k) => !PUBLIC.has(k) && !isPublicPath(k.split(' ')[1]!));
    expect(unexpected).toEqual([]);
  });

  it('sans session : toute route privée répond 401 (ou 403 CSRF), sans exception', async () => {
    const leaks: string[] = [];
    for (const r of routes) {
      if (PUBLIC.has(key(r)) || isPublicPath(r.path)) continue;
      const res = await ctx.app.inject({
        method: r.method.toUpperCase() as 'GET',
        url: r.url,
        ...(r.method === 'get' || r.method === 'delete' ? {} : { payload: {} }),
      });
      if (![401, 403].includes(res.statusCode)) leaks.push(`${key(r)} → ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });

  it('stagiaire (lecture seule) : aucune écriture acceptée sur les données du cabinet', async () => {
    const accepted: string[] = [];
    for (const r of routes) {
      if (r.method === 'get' || INTERN_WRITES.has(key(r)) || PUBLIC.has(key(r)) || isPublicPath(r.path)) continue;
      const res = await ctx.app.inject({
        method: r.method.toUpperCase() as 'POST',
        url: r.url,
        headers: as(intern),
        ...(r.method === 'delete' ? {} : { payload: {} }),
      });
      // 403 attendu AVANT toute validation (garde centrale de auth-guard), quelle que soit la route.
      if (res.statusCode !== 403) accepted.push(`${key(r)} → ${res.statusCode}`);
    }
    expect(accepted).toEqual([]);
  });
});
