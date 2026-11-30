import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { AccountDto, AccountPage, ErrorResponse, IdParams, ListAccountsQuery } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { UsersService } from './users.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };

export const usersRoutes =
  (service: UsersService): FastifyPluginAsyncZod =>
  async (app) => {
    const adminOnly = { onRequest: [app.authenticate, app.authorize('admin')] };

    app.get('/users', {
      ...adminOnly,
      schema: { tags: ['auth'], summary: 'Comptes (par défaut : le personnel), paginé', querystring: ListAccountsQuery, response: { 200: AccountPage, ...errors } },
    }, async (req) => service.list(req.query));

    app.post('/users/:id/deactivate', {
      ...adminOnly,
      schema: {
        tags: ['auth'],
        summary: 'Désactiver un compte : accès coupé immédiatement sur tous les appareils',
        params: IdParams,
        response: { 200: AccountDto, ...errors },
      },
    }, async (req) => service.deactivate(req.params.id, principalOf(req)));

    app.post('/users/:id/reactivate', {
      ...adminOnly,
      schema: { tags: ['auth'], summary: 'Réactiver un compte (nouvelle connexion requise)', params: IdParams, response: { 200: AccountDto, ...errors } },
    }, async (req) => service.reactivate(req.params.id, principalOf(req)));
  };
