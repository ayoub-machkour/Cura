import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppAccessDto, AppAccessParams,
  BlockAppAccountRequest, AuthSessionResponse, ClaimAccountRequest, ErrorResponse, IdParams, InvitationResponse, STAFF_ROLES } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import { type CookieConfig, setSessionCookies } from '../../http/cookies';
import type { OnboardingService } from './onboarding.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse, 429: ErrorResponse };

export const onboardingRoutes =
  (service: OnboardingService, cookies: CookieConfig, authRateLimit: number): FastifyPluginAsyncZod =>
  async (app) => {
    app.post('/patients/:id/invitations', {
      onRequest: [app.authenticate, app.authorize(...STAFF_ROLES)],
      schema: {
        tags: ['patients'],
        summary: 'Générer le code d’activation de l’app pour un patient (affiché une seule fois)',
        params: IdParams,
        response: { 201: InvitationResponse, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.createInvitation(req.params.id, principalOf(req))));

    app.get('/patients/:id/app-access', {
      onRequest: [app.authenticate, app.authorize(...STAFF_ROLES)],
      schema: {
        tags: ['patients'],
        summary: 'Qui accède au dossier depuis l’application (compte du patient, proches), avec le code utilisé et qui l’a généré',
        params: IdParams,
        response: { 200: AppAccessDto, ...errors },
      },
    }, async (req) => service.appAccess(req.params.id));

    // Retirer un accès : médecin ou administrateur (jamais celui qui a pu générer le code au guichet).
    app.delete('/patients/:id/app-access/:userId', {
      onRequest: [app.authenticate, app.authorize('admin', 'doctor')],
      schema: {
        tags: ['patients'],
        summary: 'Retirer l’accès d’un compte au dossier (compte du patient désactivé, ou proche détaché)',
        params: AppAccessParams,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.revokeAccess(req.params.id, req.params.userId, principalOf(req));
      return reply.code(204).send(null);
    });

    app.post('/patients/:id/app-access/:userId/block', {
      onRequest: [app.authenticate, app.authorize('admin', 'doctor')],
      schema: {
        tags: ['patients'],
        summary: 'Bloquer un compte de l’application (abus) : connexion refusée, sessions coupées ; documents envoyés retirés en option',
        params: AppAccessParams,
        body: BlockAppAccountRequest,
        response: { 200: z.object({ deletedDocuments: z.number().int() }), ...errors },
      },
    }, async (req) => service.blockAccount(req.params.id, req.params.userId, req.body, principalOf(req)));

    app.post('/patients/:id/app-access/:userId/unblock', {
      onRequest: [app.authenticate, app.authorize('admin', 'doctor')],
      schema: { tags: ['patients'], summary: 'Débloquer un compte de l’application', params: AppAccessParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.unblockAccount(req.params.id, req.params.userId, principalOf(req));
      return reply.code(204).send(null);
    });

    app.post('/auth/claim', {
      config: { rateLimit: { max: authRateLimit, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        summary: 'Activer son compte avec le code remis par le cabinet (retrouve tout son historique)',
        security: [],
        body: ClaimAccountRequest,
        response: { 201: AuthSessionResponse, ...errors },
      },
    }, async (req, reply) => {
      const session = await service.claim(req.body, { ip: req.ip, userAgent: req.headers['user-agent'] });
      setSessionCookies(reply, session, cookies);
      return reply.code(201).send({ user: session.user, csrfToken: session.csrfToken });
    });
  };
