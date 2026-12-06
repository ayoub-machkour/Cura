import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { AnnounceDelayRequest, CABINET_ROLES, DelayAnnouncementDto, DoctorParams, ErrorResponse, TodayDelayDto } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { DelayNotices } from './delay-notices';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };

export const delayRoutes =
  (service: DelayNotices): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/doctors/:doctorId/delay-announcements/today', {
      onRequest: [app.authenticate, app.authorize(...CABINET_ROLES)],
      schema: { tags: ['visits'], summary: 'Dernier retard annoncé aujourd’hui', params: DoctorParams, response: { 200: TodayDelayDto, ...errors } },
    }, async (req) => service.today(req.params.doctorId));

    app.post('/doctors/:doctorId/delay-announcements', {
      onRequest: [app.authenticate, app.authorize('admin', 'doctor', 'secretary')],
      schema: {
        tags: ['visits'],
        summary: 'Annoncer un retard du médecin aux patients du jour (notification) ; liste ceux à appeler',
        params: DoctorParams,
        body: AnnounceDelayRequest,
        response: { 200: DelayAnnouncementDto, ...errors },
      },
    }, async (req) => service.announce(req.params.doctorId, req.body.minutes, principalOf(req)));
  };
