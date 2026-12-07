import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AuthSessionResponse,
  ChangePasswordRequest,
  ErrorResponse,
  LoginRequest,
  LoginResponse,
  RegisterPatientRequest,
  ResendLoginCodeRequest,
  UserDto,
  VerifyLoginCodeRequest,
} from '@cura/shared';
import { UnauthorizedError } from '../../common/errors';
import { assertCsrf, principalOf } from '../../http/auth-guard';
import { clearSessionCookies, COOKIE, type CookieConfig, setSessionCookies, setTrustedDeviceCookie } from '../../http/cookies';
import type { AuthService, ClientContext } from './auth.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 409: ErrorResponse, 429: ErrorResponse, 503: ErrorResponse };

const clientContext = (req: FastifyRequest): ClientContext => ({
  ip: req.ip,
  userAgent: req.headers['user-agent'],
  deviceToken: req.cookies[COOKIE.device],
});

export const authRoutes =
  (service: AuthService, cookies: CookieConfig, authRateLimit: number): FastifyPluginAsyncZod =>
  async (app) => {
    // Limite stricte sur les routes sensibles (force brute, création de comptes en masse).
    const strict = { rateLimit: { max: authRateLimit, timeWindow: '1 minute' } };

    app.post('/auth/register', {
      config: strict,
      schema: { tags: ['auth'], summary: 'Inscription patient (app mobile)', security: [], body: RegisterPatientRequest, response: { 201: AuthSessionResponse, ...errors } },
    }, async (req, reply) => {
      const session = await service.registerPatient(req.body, clientContext(req));
      setSessionCookies(reply, session, cookies);
      return reply.code(201).send({ user: session.user, csrfToken: session.csrfToken });
    });

    app.post('/auth/login', {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Connexion · pose les cookies de session, ou demande le code envoyé par email (personnel)',
        security: [],
        body: LoginRequest,
        response: { 200: LoginResponse, ...errors },
      },
    }, async (req, reply) => {
      const outcome = await service.login(req.body.email, req.body.password, clientContext(req));
      if (outcome.kind === 'code') return outcome.challenge;
      setSessionCookies(reply, outcome.session, cookies);
      return { user: outcome.session.user, csrfToken: outcome.session.csrfToken };
    });

    app.post('/auth/login/verify', {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Code de connexion reçu par email · ouvre la session (et garde l’ordinateur de confiance si demandé)',
        security: [],
        body: VerifyLoginCodeRequest,
        response: { 200: AuthSessionResponse, ...errors },
      },
    }, async (req, reply) => {
      const { session, trustedDevice } = await service.verifyLoginCode(req.body, clientContext(req));
      setSessionCookies(reply, session, cookies);
      if (trustedDevice) setTrustedDeviceCookie(reply, trustedDevice, cookies);
      return { user: session.user, csrfToken: session.csrfToken };
    });

    app.post('/auth/login/resend', {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Renvoyer le code de connexion (30 s au moins entre deux envois)',
        security: [],
        body: ResendLoginCodeRequest,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.resendLoginCode(req.body.challengeId);
      return reply.code(204).send(null);
    });

    app.post('/auth/refresh', {
      config: strict,
      schema: { tags: ['auth'], summary: 'Rotation du refresh token (cookie httpOnly)', response: { 200: AuthSessionResponse, ...errors } },
    }, async (req, reply) => {
      assertCsrf(req);
      const raw = req.cookies[COOKIE.refresh];
      if (!raw) throw new UnauthorizedError('INVALID_REFRESH_TOKEN', 'Session expirée, veuillez vous reconnecter');
      try {
        const session = await service.refresh(raw, clientContext(req));
        setSessionCookies(reply, session, cookies);
        return { user: session.user, csrfToken: session.csrfToken };
      } catch (err) {
        clearSessionCookies(reply, cookies);
        throw err;
      }
    });

    app.post('/auth/logout', {
      schema: { tags: ['auth'], summary: 'Déconnexion de cet appareil', response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      assertCsrf(req);
      await service.logout(req.cookies[COOKIE.refresh], req.principal?.sub);
      clearSessionCookies(reply, cookies);
      return reply.code(204).send(null);
    });

    app.post('/me/password', {
      onRequest: [app.authenticate],
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Changer son mot de passe (obligatoire après un mot de passe temporaire) · autres appareils déconnectés',
        body: ChangePasswordRequest,
        response: { 200: AuthSessionResponse, ...errors, 422: ErrorResponse },
      },
    }, async (req, reply) => {
      const session = await service.changePassword(principalOf(req).sub, req.body, clientContext(req));
      setSessionCookies(reply, session, cookies);
      return { user: session.user, csrfToken: session.csrfToken };
    });

    app.get('/auth/me', {
      onRequest: [app.authenticate],
      schema: { tags: ['auth'], summary: 'Utilisateur connecté', response: { 200: UserDto, ...errors } },
    }, async (req) => service.me(principalOf(req).sub));

  };
