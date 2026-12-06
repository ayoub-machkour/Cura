import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ErrorResponse, UpdateLocaleRequest } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { UsersService } from './users.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };

export const usersRoutes =
  (service: UsersService): FastifyPluginAsyncZod =>
  async (app) => {
    app.put('/me/locale', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['auth'],
        summary: 'Langue du compte (français ou darija) : les rappels email et push partent dans cette langue',
        body: UpdateLocaleRequest,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.setLocale(principalOf(req), req.body.locale);
      return reply.code(204).send(null);
    });

  };
