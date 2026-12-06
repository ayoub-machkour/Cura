/**
 * Authentification et autorisation (RBAC).
 *
 *   onRequest: [app.authenticate, app.authorize('doctor', 'secretary')]
 *
 * - `authenticate` : lit l'access token (cookie httpOnly, ou en-tête Bearer pour les
 *   outils), le vérifie, et applique la protection CSRF aux requêtes à effet de bord
 *   authentifiées par cookie.
 * - `authorize`    : refuse (403) si le rôle n'est pas dans la liste.
 */
import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest, onRequestAsyncHookHandler } from 'fastify';
import type { Role } from '@cura/shared';
import { ForbiddenError, UnauthorizedError } from '../common/errors';
import { isSessionRevoked, type SessionRevocationStore } from '../common/security/session-revocation';
import { type AccessTokenService, type AuthPrincipal, safeEqual } from '../common/security/tokens';
import { COOKIE, CSRF_HEADER } from './cookies';

declare module 'fastify' {
  interface FastifyRequest {
    principal: AuthPrincipal | null;
  }
  interface FastifyInstance {
    authenticate: onRequestAsyncHookHandler;
    authorize: (...roles: Role[]) => onRequestAsyncHookHandler;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Double-submit : l'en-tête doit égaler le cookie. Un site tiers ne peut lire ni l'un ni l'autre. */
export function assertCsrf(req: FastifyRequest): void {
  if (SAFE_METHODS.has(req.method)) return;
  const cookie = req.cookies[COOKIE.csrf];
  const header = req.headers[CSRF_HEADER];
  if (!cookie || typeof header !== 'string' || !safeEqual(cookie, header)) {
    throw new ForbiddenError('Jeton CSRF manquant ou invalide');
  }
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Écritures permises au stagiaire : sa langue, ses téléphones, ses notifications. Rien du cabinet. */
export const INTERN_SELF_WRITES = new Set([
  '/api/v1/me/locale',
  '/api/v1/me/push-tokens',
  '/api/v1/me/push-tokens/unregister',
  '/api/v1/notifications/:id/read',
  '/api/v1/notifications/read-all',
]);

/** Mot de passe temporaire : seules ces routes répondent tant qu'il n'est pas remplacé. */
export const TEMPORARY_PASSWORD_ROUTES = new Set(['/api/v1/auth/me', '/api/v1/me/password', '/api/v1/me/locale']);

export function principalOf(req: FastifyRequest): AuthPrincipal {
  if (!req.principal) throw new UnauthorizedError();
  return req.principal;
}

export const authGuard = fp<{ tokens: AccessTokenService; revocations: SessionRevocationStore }>(
  async (app, { tokens, revocations }) => {
    app.decorateRequest('principal', null);

    app.decorate('authenticate', async (req: FastifyRequest, _reply: FastifyReply) => {
      const bearer = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
      const token = bearer ?? req.cookies[COOKIE.access];
      if (!token) throw new UnauthorizedError();

      const session = tokens.verifySession(token);
      if (!session) throw new UnauthorizedError('TOKEN_INVALID', 'Session expirée ou invalide');
      const { principal } = session;

      // Compte désactivé ou dossier fusionné depuis l'émission du jeton : accès coupé immédiatement.
      const revoked = await isSessionRevoked(revocations, principal.sub, session.issuedAtMs, (err) =>
        req.log.warn({ err, event: 'auth.revocation_check_skipped' }, 'session revocation check skipped (redis unavailable)'),
      );
      if (revoked) throw new UnauthorizedError('SESSION_REVOKED', 'Votre session a été fermée. Veuillez vous reconnecter.');

      // Le navigateur envoie les cookies automatiquement → CSRF possible. Pas avec un Bearer.
      if (!bearer) assertCsrf(req);

      // Stagiaire : lecture seule PARTOUT, vérifiée ici une fois pour toutes (une route qui oublierait
      // sa propre vérification reste protégée). Seules ses préférences personnelles s'écrivent.
      if (principal.role === 'intern' && !READ_METHODS.has(req.method) && !INTERN_SELF_WRITES.has(req.routeOptions.url ?? '')) {
        req.log.warn({ event: 'auth.forbidden', reason: 'intern_read_only' }, 'access denied');
        throw new ForbiddenError('Accès en lecture seule pour un stagiaire.');
      }

      // Mot de passe donné par le médecin : à remplacer avant toute autre action (vérifié ici, pour toutes les routes).
      if (principal.pwd && !TEMPORARY_PASSWORD_ROUTES.has(req.routeOptions.url ?? '')) {
        throw new ForbiddenError('Choisissez votre mot de passe avant de continuer.', 'PASSWORD_CHANGE_REQUIRED');
      }

      req.principal = principal;
      req.log = req.log.child({ userId: principal.sub, role: principal.role });
    });

    app.decorate('authorize', (...roles: Role[]) => async (req: FastifyRequest) => {
      const principal = principalOf(req);
      if (!roles.includes(principal.role)) {
        req.log.warn({ event: 'auth.forbidden', required: roles }, 'access denied');
        throw new ForbiddenError();
      }
    });
  },
  { name: 'auth-guard', dependencies: ['@fastify/cookie'] },
);
