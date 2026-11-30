import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CreateLinkRequest, ErrorResponse, IdParams, LinkRequestPage, ListLinkRequestsQuery, MergeResultDto, STAFF_ROLES } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { RecordsService } from './records.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };

export const recordsRoutes =
  (service: RecordsService): FastifyPluginAsyncZod =>
  async (app) => {
    const staff = { onRequest: [app.authenticate, app.authorize(...STAFF_ROLES)] };

    app.get('/patient-link-requests', {
      ...staff,
      schema: {
        tags: ['patients'],
        summary: 'Dossiers à rapprocher (inscriptions app ↔ dossiers historiques), paginé',
        querystring: ListLinkRequestsQuery,
        response: { 200: LinkRequestPage, ...errors },
      },
    }, async (req) => service.listPending(req.query));

    app.post('/patients/:id/link-requests', {
      ...staff,
      schema: {
        tags: ['patients'],
        summary: 'Signaler que ce dossier (créé par l’app) correspond à un dossier historique',
        params: IdParams,
        body: CreateLinkRequest,
        response: { 201: z.object({ id: z.uuid() }), ...errors },
      },
    }, async (req, reply) => reply.code(201).send(await service.request(req.params.id, req.body, principalOf(req))));

    app.post('/patient-link-requests/:id/approve', {
      ...staff,
      schema: {
        tags: ['patients'],
        summary: 'Valider : fusion dans le dossier historique (RDV, famille, profil médical, compte)',
        params: IdParams,
        response: { 200: MergeResultDto, ...errors },
      },
    }, async (req) => service.approve(req.params.id, principalOf(req)));

    app.post('/patient-link-requests/:id/reject', {
      ...staff,
      schema: { tags: ['patients'], summary: 'Rejeter : ce ne sont pas les mêmes personnes', params: IdParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.reject(req.params.id, principalOf(req));
      return reply.code(204).send(null);
    });
  };
