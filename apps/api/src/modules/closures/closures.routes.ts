import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CABINET_ROLES,
  CancelClosedAppointmentsRequest,
  CancelClosedAppointmentsResponse,
  ClosureParams,
  ClosuresOverviewDto,
  CreateClosureRequest,
  CreateClosureResponse,
  DoctorParams,
  ErrorResponse,
  HolidayParams,
  SetHolidayOpenRequest,
} from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { ClosuresService } from './closures.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };
const MANAGERS = ['admin', 'doctor', 'secretary'] as const;

export const closuresRoutes =
  (service: ClosuresService): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/doctors/:doctorId/closures', {
      onRequest: [app.authenticate, app.authorize(...CABINET_ROLES)],
      schema: { tags: ['closures'], summary: 'Jours fériés des 12 prochains mois, congés et absences à venir', params: DoctorParams, response: { 200: ClosuresOverviewDto, ...errors } },
    }, async (req) => service.overview(req.params.doctorId));

    app.post('/doctors/:doctorId/closures', {
      onRequest: [app.authenticate, app.authorize(...MANAGERS)],
      schema: {
        tags: ['closures'],
        summary: 'Fermer le cabinet sur une période (congé, absence) ; les créneaux libres sont retirés',
        params: DoctorParams,
        body: CreateClosureRequest,
        response: { 201: CreateClosureResponse, ...errors },
      },
    }, async (req, reply) => {
      const { from, to, reason, note } = req.body;
      reply.status(201);
      return service.create(req.params.doctorId, { from, to, reason, note: note ?? null }, principalOf(req));
    });

    app.delete('/doctors/:doctorId/closures/:id', {
      onRequest: [app.authenticate, app.authorize(...MANAGERS)],
      schema: { tags: ['closures'], summary: 'Retirer une fermeture', params: ClosureParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.remove(req.params.doctorId, req.params.id, principalOf(req));
      return reply.status(204).send(null);
    });

    app.put('/doctors/:doctorId/holidays/:date', {
      onRequest: [app.authenticate, app.authorize(...MANAGERS)],
      schema: {
        tags: ['closures'],
        summary: 'Jour férié : le cabinet travaille (open) ou reste fermé',
        params: HolidayParams,
        body: SetHolidayOpenRequest,
        response: { 200: z.object({ removedSlots: z.number().int() }), ...errors },
      },
    }, async (req) => service.setHolidayOpen(req.params.doctorId, req.params.date, req.body.open, principalOf(req)));

    app.post('/doctors/:doctorId/closures/cancel-appointments', {
      onRequest: [app.authenticate, app.authorize(...MANAGERS)],
      schema: {
        tags: ['closures'],
        summary: 'Annuler les rendez-vous pris sur les jours fermés d’une période (chaque patient est prévenu)',
        params: DoctorParams,
        body: CancelClosedAppointmentsRequest,
        response: { 200: CancelClosedAppointmentsResponse, ...errors },
      },
    }, async (req) => service.cancelAppointments(req.params.doctorId, req.body.from, req.body.to, principalOf(req)));
  };
