import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ActivityDto,
  CreateInternRequest,
  CreateReplacementRequest,
  ErrorResponse,
  IdParams,
  ListActivityQuery,
  page,
  PracticeAccessDto,
  TeamDto,
  UpdatePracticeAccessRequest,
} from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { TeamService } from './team.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 409: ErrorResponse, 422: ErrorResponse };

/** Équipe : consultation par le titulaire et l'admin ; le service vérifie qu'un remplaçant ne la gère pas. */
export const teamRoutes =
  (service: TeamService): FastifyPluginAsyncZod =>
  async (app) => {
    const managers = { onRequest: [app.authenticate, app.authorize('admin', 'doctor')] };
    const tags = ['équipe'];

    app.get('/team', { ...managers, schema: { tags, summary: 'Titulaire et accès temporaires (remplaçants, stagiaires)', response: { 200: TeamDto, ...errors } } }, async (req) => {
      await service.assertCanManage(principalOf(req));
      return service.get();
    });

    app.post('/team/replacements', {
      ...managers,
      schema: { tags, summary: 'Ajouter un remplaçant pour une période', body: CreateReplacementRequest, response: { 201: PracticeAccessDto, ...errors } },
    }, async (req, reply) => reply.code(201).send(await service.addReplacement(req.body, principalOf(req))));

    app.post('/team/interns', {
      ...managers,
      schema: { tags, summary: 'Ajouter un stagiaire pour une période', body: CreateInternRequest, response: { 201: PracticeAccessDto, ...errors } },
    }, async (req, reply) => reply.code(201).send(await service.addIntern(req.body, principalOf(req))));

    app.patch('/team/:id', {
      ...managers,
      schema: { tags, summary: 'Modifier la période d’un accès', params: IdParams, body: UpdatePracticeAccessRequest, response: { 200: PracticeAccessDto, ...errors } },
    }, async (req) => service.updatePeriod(req.params.id, req.body, principalOf(req)));

    app.get('/team/:id/activity', {
      ...managers,
      schema: {
        tags,
        summary: 'Ce que ce membre a fait au cabinet (journal, plus récent d’abord)',
        params: IdParams,
        querystring: ListActivityQuery,
        response: { 200: page(ActivityDto), ...errors },
      },
    }, async (req) => service.activity(req.params.id, req.query, principalOf(req)));

    app.get('/team/secretaries/:id/activity', {
      ...managers,
      schema: {
        tags,
        summary: 'Ce qu’un compte du secrétariat a fait au cabinet (journal, plus récent d’abord)',
        params: IdParams,
        querystring: ListActivityQuery,
        response: { 200: page(ActivityDto), ...errors },
      },
    }, async (req) => service.secretaryActivity(req.params.id, req.query, principalOf(req)));

    app.post('/team/:id/end', {
      ...managers,
      schema: { tags, summary: 'Mettre fin à un accès maintenant (sessions coupées)', params: IdParams, response: { 200: PracticeAccessDto, ...errors } },
    }, async (req) => service.end(req.params.id, principalOf(req)));
  };
