/**
 * Une secrétaire quitte le cabinet : le médecin titulaire désactive son compte (« Équipe ») et
 * l'accès est coupé IMMÉDIATEMENT. Il n'y a pas de compte administrateur.
 */
import type { AddressInfo } from 'node:net';
import { REALTIME_PATH } from '@cura/shared';
import { io as connectClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COOKIE } from '../../src/http/cookies';
import { as, createTestContext, login, PASSWORD, resetState, type Session, staffSession, type TestContext, titularSession } from './helpers';

let ctx: TestContext;
let titular: Session;
let baseUrl: string;

beforeAll(async () => {
  ctx = await createTestContext();
  await ctx.app.listen({ host: '127.0.0.1', port: 0 });
  baseUrl = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => ctx.close());
beforeEach(async () => {
  await resetState(ctx);
  titular = (await titularSession(ctx)).session;
});

const deactivate = (id: string, s: Session = titular) =>
  ctx.app.inject({ method: 'POST', url: `/api/v1/team/secretaries/${id}/deactivate`, headers: as(s) });
const reactivate = (id: string) => ctx.app.inject({ method: 'POST', url: `/api/v1/team/secretaries/${id}/reactivate`, headers: as(titular) });
const me = (s: Session) => ctx.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: as(s) });

describe('désactivation d’un compte (départ d’une secrétaire)', () => {
  it('coupe immédiatement l’accès : jeton en cours refusé, refresh refusé, connexion refusée', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    expect((await me(secretary)).statusCode).toBe(200);

    const res = await deactivate(secretary.user.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ isActive: false });

    const after = await me(secretary);
    expect(after.statusCode).toBe(401);
    expect(after.json().code).toBe('SESSION_REVOKED');
    const refresh = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: as(secretary) });
    expect(refresh.statusCode).toBe(401);
    await expect(login(ctx.app, secretary.user.email)).rejects.toThrow(/401/);
  });

  it('coupe aussi sa connexion temps réel en cours', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    const socket: Socket = connectClient(baseUrl, {
      path: REALTIME_PATH,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: { origin: 'http://localhost:5173', cookie: `${COOKIE.access}=${secretary.cookies[COOKIE.access]}` },
    });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve));
      await deactivate(secretary.user.id);
      expect(await disconnected).toBe('io server disconnect');

      // Et elle ne peut pas se reconnecter avec son ancien jeton.
      const retry = connectClient(baseUrl, {
        path: REALTIME_PATH,
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        extraHeaders: { origin: 'http://localhost:5173', cookie: `${COOKIE.access}=${secretary.cookies[COOKIE.access]}` },
      });
      const error = await new Promise<Error>((resolve) => retry.once('connect_error', resolve));
      retry.close();
      expect(error.message).toBe('SESSION_REVOKED');
    } finally {
      socket.close();
    }
  });

  it('les autres comptes ne sont pas affectés', async () => {
    const leaving = await staffSession(ctx, 'secretary');
    const staying = await staffSession(ctx, 'secretary');
    await deactivate(leaving.user.id);
    expect((await me(staying)).statusCode).toBe(200);
    expect((await me(titular)).statusCode).toBe(200);
  });

  it('réactivation : une nouvelle connexion fonctionne, les anciennes sessions restent fermées', async () => {
    const secretary = await staffSession(ctx, 'secretary');
    await deactivate(secretary.user.id);
    expect((await reactivate(secretary.user.id)).json().isActive).toBe(true);
    expect((await me(secretary)).statusCode).toBe(401);
    const fresh = await login(ctx.app, secretary.user.email, PASSWORD);
    expect((await me(fresh)).statusCode).toBe(200);
  });

  it('compte inconnu ou qui n’est pas du secrétariat → 404 ; la secrétaire ne désactive personne (403)', async () => {
    expect((await deactivate('3f1c2a6e-8b4d-4c1a-9e2f-1a2b3c4d5e6f')).statusCode).toBe(404);
    expect((await deactivate(titular.user.id)).statusCode).toBe(404);
    const secretary = await staffSession(ctx, 'secretary');
    const other = await staffSession(ctx, 'secretary');
    expect((await deactivate(other.user.id, secretary)).statusCode).toBe(403);
  });
});
