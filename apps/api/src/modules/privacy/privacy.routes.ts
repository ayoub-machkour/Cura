import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { AccountDeletionStatusDto, DataExportDto, ErrorResponse, RequestAccountDeletion } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { PrivacyService } from './privacy.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 422: ErrorResponse };
const tags = ['privacy'];

export const privacyRoutes =
  (service: PrivacyService): FastifyPluginAsyncZod =>
  async (app) => {
    const guard = { onRequest: [app.authenticate, app.authorize('patient')] };

    app.get('/me/data-export', {
      ...guard,
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
      schema: { tags, summary: 'Télécharger mes données (moi et les proches que je gère)', response: { 200: DataExportDto, ...errors } },
    }, async (req) => service.exportData(principalOf(req)));

    app.get('/me/account-deletion', {
      ...guard,
      schema: { tags, summary: 'Suppression de mon compte prévue ?', response: { 200: AccountDeletionStatusDto, ...errors } },
    }, async (req) => service.status(principalOf(req)));

    app.post('/me/account-deletion', {
      ...guard,
      config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
      schema: {
        tags,
        summary: 'Demander la suppression de mon compte (mot de passe redemandé ; effective après le délai, annulable)',
        body: RequestAccountDeletion,
        response: { 200: AccountDeletionStatusDto, ...errors },
      },
    }, async (req) => service.requestDeletion(principalOf(req), req.body.password));

    app.delete('/me/account-deletion', {
      ...guard,
      schema: { tags, summary: 'Annuler la suppression prévue de mon compte', response: { 200: AccountDeletionStatusDto, ...errors } },
    }, async (req) => service.cancelDeletion(principalOf(req)));
  };
