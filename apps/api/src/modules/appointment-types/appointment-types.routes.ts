import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AppointmentTypeDto,
  AppointmentTypePage,
  CreateAppointmentTypeRequest,
  ErrorResponse,
  IdParams,
  ListAppointmentTypesQuery,
  UpdateAppointmentTypeRequest,
} from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { AppointmentTypesService } from './appointment-types.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };

export const appointmentTypesRoutes =
  (service: AppointmentTypesService): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/appointment-types', {
      onRequest: [app.authenticate],
      schema: {
        tags: ['appointment-types'],
        summary: 'Soins et motifs, paginé (avec doctorId : ceux de ce médecin + les motifs communs)',
        querystring: ListAppointmentTypesQuery,
        response: { 200: AppointmentTypePage, ...errors },
      },
    }, async (req) => service.listFor(principalOf(req), req.query));

    app.post('/appointment-types', {
      onRequest: [app.authenticate, app.authorize('doctor')],
      schema: {
        tags: ['appointment-types'],
        summary: 'Créer un soin avec son prix (le médecin crée ses propres soins)',
        body: CreateAppointmentTypeRequest,
        response: { 201: AppointmentTypeDto, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.create(req.body, principalOf(req))));

    app.patch('/appointment-types/:id', {
      onRequest: [app.authenticate, app.authorize('doctor')],
      schema: {
        tags: ['appointment-types'],
        summary: 'Modifier un soin (médecin : ses soins ; titulaire : aussi les motifs communs)',
        params: IdParams,
        body: UpdateAppointmentTypeRequest,
        response: { 200: AppointmentTypeDto, ...errors },
      },
    }, async (req) => service.update(req.params.id, req.body, principalOf(req)));
  };
