/**
 * Session des APPLICATIONS NATIVES (mobile Android / iOS) : /auth/native/*.
 *
 * Mêmes services, mêmes règles que les routes navigateur (verrouillage, rotation, détection de vol),
 * mais sans cookie : les jetons voyagent dans le corps de la réponse et l'application les garde dans
 * le coffre sécurisé du téléphone. Le jeton d'accès est ensuite envoyé en `Authorization: Bearer`
 * (pas de CSRF : rien n'est envoyé automatiquement par le système).
 */
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ClaimAccountRequest,
  ErrorResponse,
  LoginRequest,
  NativeRefreshRequest,
  NativeSessionResponse,
  RegisterPatientRequest,
} from '@cura/shared';
import type { OnboardingService } from '../onboarding/onboarding.service';
import type { AuthService, ClientContext, Session } from './auth.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse, 429: ErrorResponse };

const clientContext = (req: FastifyRequest): ClientContext => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

export const toNativeSession = (s: Session, now = Date.now()): NativeSessionResponse => ({
  user: s.user,
  accessToken: s.accessToken,
  accessTokenExpiresAt: new Date(now + s.accessTokenTtlSeconds * 1000).toISOString(),
  refreshToken: s.refreshToken,
  refreshTokenExpiresAt: s.refreshExpiresAt.toISOString(),
});

export const nativeAuthRoutes =
  (auth: AuthService, onboarding: OnboardingService, authRateLimit: number): FastifyPluginAsyncZod =>
  async (app) => {
    const strict = { rateLimit: { max: authRateLimit, timeWindow: '1 minute' } };
    const tags = ['auth (application mobile)'];

    app.post('/auth/native/register', {
      config: strict,
      schema: { tags, summary: 'Inscription patient depuis l’application', security: [], body: RegisterPatientRequest, response: { 201: NativeSessionResponse, ...errors } },
    }, async (req, reply) => reply.code(201).send(toNativeSession(await auth.registerPatient(req.body, clientContext(req)))));

    app.post('/auth/native/login', {
      config: strict,
      schema: { tags, summary: 'Connexion depuis l’application (jetons dans la réponse)', security: [], body: LoginRequest, response: { 200: NativeSessionResponse, ...errors } },
    }, async (req) => {
      const outcome = await auth.login(req.body.email, req.body.password, clientContext(req), 'native');
      // Personnel sans double vérification (désactivée) : session comme avant.
      if (outcome.kind === 'code') throw new Error('code de connexion inattendu sur l’application mobile');
      return toNativeSession(outcome.session);
    });

    app.post('/auth/native/claim', {
      config: strict,
      schema: {
        tags,
        summary: 'Activer son compte avec le code remis par le cabinet (retrouve tout son historique)',
        security: [],
        body: ClaimAccountRequest,
        response: { 201: NativeSessionResponse, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(toNativeSession(await onboarding.claim(req.body, clientContext(req)))));

    app.post('/auth/native/refresh', {
      config: strict,
      schema: {
        tags,
        summary: 'Renouveler la session (rotation : l’ancien jeton devient invalide ; sa réutilisation révoque l’appareil)',
        security: [],
        body: NativeRefreshRequest,
        response: { 200: NativeSessionResponse, ...errors },
      },
    }, async (req) => toNativeSession(await auth.refresh(req.body.refreshToken, clientContext(req))));

    app.post('/auth/native/logout', {
      schema: { tags, summary: 'Déconnexion de cet appareil (idempotent)', security: [], body: NativeRefreshRequest, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await auth.logout(req.body.refreshToken);
      return reply.code(204).send(null);
    });
  };
