import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AnnounceDelayRequest, CABINET_ROLES, DelayAnnouncementDto, DoctorParams, ErrorResponse, TodayDelayDto } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { DelayNotices } from './delay-notices';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };

export const delayRoutes =
  (service: DelayNotices): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/doctors/:doctorId/delay-announcements/today', {
      onRequest: [app.authenticate, app.authorize(...CABINET_ROLES)],
      schema: { tags: ['visits'], summary: 'Retard annoncé aujourd’hui et pas encore rattrapé', params: DoctorParams, response: { 200: TodayDelayDto, ...errors } },
    }, async (req) => service.today(req.params.doctorId));

    app.post('/doctors/:doctorId/delay-announcements', {
      onRequest: [app.authenticate, app.authorize('doctor', 'secretary')],
      schema: {
        tags: ['visits'],
        summary: 'Annoncer un retard du médecin aux patients du jour (notification) ; liste ceux à appeler',
        params: DoctorParams,
        body: AnnounceDelayRequest,
        response: { 200: DelayAnnouncementDto, ...errors },
      },
    }, async (req) => service.announce(req.params.doctorId, req.body.minutes, principalOf(req)));

    app.post('/doctors/:doctorId/delay-announcements/end', {
      onRequest: [app.authenticate, app.authorize('doctor', 'secretary')],
      schema: {
        tags: ['visits'],
        summary: 'Retard rattrapé : l’annonce disparaît de la file d’attente (aucun message aux patients)',
        params: DoctorParams,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.end(req.params.doctorId, principalOf(req));
      return reply.code(204).send(null);
    });
  };
