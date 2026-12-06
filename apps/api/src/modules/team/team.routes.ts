import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ActivityDto,
  CreateInternRequest,
  CreateReplacementRequest,
  CreateSecretaryRequest,
  ErrorResponse,
  IdParams,
  ListActivityQuery,
  page,
  PracticeAccessDto,
  ResetStaffPasswordRequest,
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

    const Secretary = TeamDto.shape.secretaries.element;

    app.post('/team/secretaries', {
      ...managers,
      schema: { tags, summary: 'Ajouter une secrétaire (mot de passe temporaire, à changer à sa première connexion)', body: CreateSecretaryRequest, response: { 201: Secretary, ...errors } },
    }, async (req, reply) => reply.code(201).send(await service.addSecretary(req.body, principalOf(req))));

    app.post('/team/secretaries/:id/password', {
      ...managers,
      schema: {
        tags,
        summary: 'Mot de passe oublié : nouveau mot de passe temporaire, sessions coupées',
        params: IdParams,
        body: ResetStaffPasswordRequest,
        response: { 200: Secretary, ...errors },
      },
    }, async (req) => service.resetSecretaryPassword(req.params.id, req.body, principalOf(req)));

    app.post('/team/secretaries/:id/deactivate', {
      ...managers,
      schema: { tags, summary: 'Désactiver un compte du secrétariat (accès coupé aussitôt)', params: IdParams, response: { 200: Secretary, ...errors } },
    }, async (req) => service.setSecretaryActive(req.params.id, false, principalOf(req)));

    app.post('/team/secretaries/:id/reactivate', {
      ...managers,
      schema: { tags, summary: 'Réactiver un compte du secrétariat', params: IdParams, response: { 200: Secretary, ...errors } },
    }, async (req) => service.setSecretaryActive(req.params.id, true, principalOf(req)));

    app.post('/team/:id/end', {
      ...managers,
      schema: { tags, summary: 'Mettre fin à un accès maintenant (sessions coupées)', params: IdParams, response: { 200: PracticeAccessDto, ...errors } },
    }, async (req) => service.end(req.params.id, principalOf(req)));
  };
