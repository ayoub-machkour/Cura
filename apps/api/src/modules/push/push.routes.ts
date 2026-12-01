import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ErrorResponse, PushTokenDto, PushTokenList, RegisterPushTokenRequest, UnregisterPushTokenRequest } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { PushService } from './push.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse };

export const pushRoutes =
  (service: PushService): FastifyPluginAsyncZod =>
  async (app) => {
    const authenticated = { onRequest: [app.authenticate] };

    app.put('/me/push-tokens', {
      ...authenticated,
      schema: {
        tags: ['push'],
        summary: 'Enregistrer cet appareil pour les notifications (idempotent, à chaque ouverture de l’app)',
        body: RegisterPushTokenRequest,
        response: { 200: PushTokenDto, ...errors },
      },
    }, async (req) => service.register(principalOf(req), req.body));

    app.post('/me/push-tokens/unregister', {
      ...authenticated,
      schema: { tags: ['push'], summary: 'Ne plus recevoir de notifications sur cet appareil (déconnexion)', body: UnregisterPushTokenRequest, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.unregister(principalOf(req), req.body.token);
      return reply.code(204).send(null);
    });

    app.get('/me/push-tokens', {
      ...authenticated,
      schema: { tags: ['push'], summary: 'Appareils recevant les notifications (10 au maximum)', response: { 200: PushTokenList, ...errors } },
    }, async (req) => ({ data: await service.list(principalOf(req)) }));
  };
