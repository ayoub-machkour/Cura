import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { CreateWaitlistEntryRequest, ErrorResponse, IdParams, ListWaitlistQuery, WaitlistEntryDto, WaitlistListDto } from '@cura/shared';
import { z } from 'zod';
import { principalOf } from '../../http/auth-guard';
import type { WaitlistService } from './waitlist.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };

export const waitlistRoutes =
  (service: WaitlistService): FastifyPluginAsyncZod =>
  async (app) => {
    app.post('/waitlist', {
      onRequest: [app.authenticate, app.authorize('patient', 'secretary', 'admin', 'doctor')],
      schema: {
        tags: ['waitlist'],
        summary: 'Inscrire un dossier sur la liste d’attente d’un médecin (patient : lui-même ou un proche)',
        body: CreateWaitlistEntryRequest,
        response: { 201: WaitlistEntryDto, ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.create(req.body, principalOf(req))));

    app.get('/waitlist', {
      onRequest: [app.authenticate, app.authorize('secretary', 'admin', 'doctor', 'intern')],
      schema: {
        tags: ['waitlist'],
        summary: 'Liste d’attente d’un médecin, dans l’ordre où les inscrits seront prévenus',
        querystring: ListWaitlistQuery,
        response: { 200: WaitlistListDto, ...errors },
      },
    }, async (req) => ({ data: await service.listForDoctor(req.query.doctorId) }));

    app.get('/waitlist/mine', {
      onRequest: [app.authenticate, app.authorize('patient')],
      schema: {
        tags: ['waitlist'],
        summary: 'Inscriptions du patient et de ses proches, avec la place proposée s’il y en a une',
        response: { 200: WaitlistListDto, ...errors },
      },
    }, async (req) => ({ data: await service.listMine(principalOf(req)) }));

    app.delete('/waitlist/:id', {
      onRequest: [app.authenticate, app.authorize('patient', 'secretary', 'admin', 'doctor')],
      schema: {
        tags: ['waitlist'],
        summary: 'Retirer une inscription (une place proposée passe au suivant)',
        params: IdParams,
        response: { 204: z.null(), ...errors },
      },
    }, async (req, reply) => {
      await service.cancel(req.params.id, principalOf(req));
      return reply.code(204).send(null);
    });
  };
