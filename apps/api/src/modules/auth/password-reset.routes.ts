import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ErrorResponse, ForgotPasswordRequest, ResetPasswordRequest } from '@cura/shared';
import type { PasswordResetService } from './password-reset.service';

const errors = { 400: ErrorResponse, 422: ErrorResponse, 429: ErrorResponse };

/** Mot de passe oublié : routes publiques, limitées comme la connexion. */
export const passwordResetRoutes =
  (service: PasswordResetService, authRateLimit: number): FastifyPluginAsyncZod =>
  async (app) => {
    const strict = { rateLimit: { max: authRateLimit, timeWindow: '1 minute' } };

    app.post('/auth/password/forgot', {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Mot de passe oublié · envoie un lien par email si le compte existe (réponse identique sinon)',
        security: [],
        body: ForgotPasswordRequest,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.request(req.body.email, req.ip);
      return reply.code(204).send(null);
    });

    app.post('/auth/password/reset', {
      config: strict,
      schema: {
        tags: ['auth'],
        summary: 'Nouveau mot de passe avec le lien reçu par email · toutes les sessions fermées',
        security: [],
        body: ResetPasswordRequest,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.reset(req.body.token, req.body.newPassword, req.ip);
      return reply.code(204).send(null);
    });
  };
