import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AppointmentActionPreview,
  AppointmentActionQuery,
  AppointmentActionRequest,
  AppointmentActionResult,
  ErrorResponse,
  IdParams,
  ReminderList,
  CABINET_ROLES,
} from '@cura/shared';
import type { RemindersService } from './reminders.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 410: ErrorResponse, 422: ErrorResponse, 429: ErrorResponse };

export const remindersRoutes =
  (service: RemindersService, publicRatePerMinute: number): FastifyPluginAsyncZod =>
  async (app) => {
    // Le jeton est la seule preuve (pas de session) ; débit limité par IP comme les routes publiques.
    const config = { rateLimit: { max: publicRatePerMinute, timeWindow: '1 minute' } };

    app.get('/appointment-actions', {
      config,
      schema: {
        tags: ['appointments'],
        summary: 'Lien d’email : récapitulatif AVANT action (lecture seule, sans compte)',
        security: [],
        querystring: AppointmentActionQuery,
        response: { 200: AppointmentActionPreview, ...errors },
      },
    }, async (req) => service.preview(req.query.token));

    app.post('/appointment-actions', {
      config,
      schema: {
        tags: ['appointments'],
        summary: 'Lien d’email : confirmer ou annuler (idempotent, sans compte)',
        security: [],
        body: AppointmentActionRequest,
        response: { 200: AppointmentActionResult, ...errors },
      },
    }, async (req) => service.apply(req.body.token));

    app.get('/appointments/:id/reminders', {
      onRequest: [app.authenticate, app.authorize(...CABINET_ROLES)],
      schema: {
        tags: ['appointments'],
        summary: 'Suivi des rappels d’un RDV (le patient a-t-il été prévenu ?)',
        params: IdParams,
        response: { 200: ReminderList, ...errors },
      },
    }, async (req) => ({ data: await service.listForAppointment(req.params.id) }));
  };
