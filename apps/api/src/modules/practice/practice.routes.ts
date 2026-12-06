import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ErrorResponse, PracticeDto, SetupRequest, SetupStatusDto, UpdatePracticeRequest } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { PracticeService } from './practice.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 409: ErrorResponse, 429: ErrorResponse };

export const practiceRoutes =
  (service: PracticeService): FastifyPluginAsyncZod =>
  async (app) => {
    // Sans compte : l'écran de connexion sait s'il faut d'abord installer le cabinet.
    app.get('/setup/status', {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: { tags: ['practice'], summary: 'Le cabinet est-il installé ?', security: [], response: { 200: SetupStatusDto, ...errors } },
    }, async () => service.status());

    app.post('/setup', {
      // Le code (≈ 119 bits) n'est pas devinable ; la limite coupe court à toute tentative en boucle.
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: {
        tags: ['practice'],
        summary: 'Installation du cabinet (premier lancement, code affiché dans les journaux du serveur)',
        security: [],
        body: SetupRequest,
        response: { 201: SetupStatusDto, ...errors },
      },
    }, async (req, reply) => {
      await service.setup(req.body);
      return reply.code(201).send({ installed: true });
    });

    app.get('/practice', {
      onRequest: [app.authenticate, app.authorize('doctor', 'admin', 'secretary', 'intern')],
      schema: { tags: ['practice'], summary: 'Nom du cabinet', response: { 200: PracticeDto, ...errors } },
    }, async () => service.get());

    app.put('/practice', {
      onRequest: [app.authenticate, app.authorize('doctor', 'admin')],
      schema: { tags: ['practice'], summary: 'Renommer le cabinet (titulaire ou admin)', body: UpdatePracticeRequest, response: { 200: PracticeDto, ...errors } },
    }, async (req) => service.rename(req.body.name, principalOf(req)));
  };
