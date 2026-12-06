import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { DoctorStatsDto, ErrorResponse, StatsQuery } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { StatsService } from './stats.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse };

export const statsRoutes =
  (service: StatsService): FastifyPluginAsyncZod =>
  async (app) => {
    app.get('/stats', {
      onRequest: [app.authenticate, app.authorize('doctor')],
      schema: {
        tags: ['stats'],
        summary: 'Tableau de bord du médecin sur une période (médecin titulaire du compte uniquement)',
        querystring: StatsQuery,
        response: { 200: DoctorStatsDto, ...errors },
      },
    }, async (req) => service.forDoctor(req.query, principalOf(req)));
  };
