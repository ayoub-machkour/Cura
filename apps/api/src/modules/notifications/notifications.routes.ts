import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ErrorResponse, ListNotificationsQuery, NotificationPage, NotificationParams, UnreadCountDto } from '@cura/shared';
import { principalOf } from '../../http/auth-guard';
import type { NotificationsService } from './notifications.service';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse };

export const notificationsRoutes =
  (service: NotificationsService): FastifyPluginAsyncZod =>
  async (app) => {
    const authenticated = { onRequest: [app.authenticate] };

    app.get('/notifications', {
      ...authenticated,
      schema: { tags: ['notifications'], summary: 'Historique des notifications, plus récentes d’abord', querystring: ListNotificationsQuery, response: { 200: NotificationPage, ...errors } },
    }, async (req) => service.list(principalOf(req), req.query));

    app.get('/notifications/unread-count', {
      ...authenticated,
      schema: { tags: ['notifications'], summary: 'Nombre de notifications non lues (100 au plus)', response: { 200: UnreadCountDto, ...errors } },
    }, async (req) => service.unreadCount(principalOf(req)));

    app.post('/notifications/:id/read', {
      ...authenticated,
      schema: { tags: ['notifications'], summary: 'Marquer une notification comme lue', params: NotificationParams, response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.markRead(principalOf(req), req.params.id);
      return reply.code(204).send(null);
    });

    app.post('/notifications/read-all', {
      ...authenticated,
      schema: { tags: ['notifications'], summary: 'Tout marquer comme lu', response: { 204: z.null(), ...errors } },
    }, async (req, reply) => {
      await service.markAllRead(principalOf(req));
      return reply.code(204).send(null);
    });
  };
