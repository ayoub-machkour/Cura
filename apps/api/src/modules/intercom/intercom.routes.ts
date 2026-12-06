/**
 * Appel interne (médecin ↔ secrétariat) : messages prédéfinis diffusés en direct aux personnes
 * connectées, sans rien conserver. Le serveur dit combien l'ont reçu (0 : personne en ligne).
 */
import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Pool } from 'pg';
import {
  ErrorResponse,
  INTERCOM_EVENT,
  IntercomOnlineDto,
  type IntercomPerson,
  SendIntercomRequest,
  SendIntercomResponse,
  STAFF_ROLES,
  type UserRole,
} from '@cura/shared';
import { NotFoundError } from '../../common/errors';
import { principalOf } from '../../http/auth-guard';
import { rooms } from '../realtime/realtime.gateway';

const errors = { 400: ErrorResponse, 401: ErrorResponse, 403: ErrorResponse, 404: ErrorResponse, 429: ErrorResponse };

/** Nom affiché : « Dr Prénom Nom » pour un médecin, le nom d'une secrétaire, sinon l'email. */
async function staffPeople(pool: Pool, ids: readonly string[]): Promise<IntercomPerson[]> {
  if (ids.length === 0) return [];
  const { rows } = await pool.query<IntercomPerson>(
    `SELECT u.id AS "userId", u.role,
            COALESCE('Dr ' || d.first_name || ' ' || d.last_name,
                     NULLIF(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
                     u.email::text) AS name
       FROM users u LEFT JOIN doctors d ON d.id = u.doctor_id
      WHERE u.id = ANY($1::uuid[]) AND u.is_active AND u.role <> 'patient'
      ORDER BY u.role, name`,
    [ids],
  );
  return rows;
}

export const intercomRoutes =
  (pool: Pool): FastifyPluginAsyncZod =>
  async (app) => {
    const staff = { onRequest: [app.authenticate, app.authorize(...STAFF_ROLES)] };

    /** Utilisateurs connectés dans une salle (toutes instances, via l'adaptateur Redis), sauf soi-même. */
    const onlineIn = async (room: string, except: string): Promise<string[]> => {
      const sockets = await app.io.in(room).fetchSockets();
      return [...new Set(sockets.map((s) => s.data.principal.sub))].filter((id) => id !== except);
    };

    app.get('/team/online', {
      ...staff,
      schema: { tags: ['équipe'], summary: 'Membres du cabinet connectés en ce moment (appel interne)', response: { 200: IntercomOnlineDto, ...errors } },
    }, async (req) => ({ people: await staffPeople(pool, await onlineIn(rooms.cabinet, principalOf(req).sub)) }));

    app.post('/team/intercom', {
      ...staff,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['équipe'],
        summary: 'Appel interne : message prédéfini à une personne, ou au secrétariat (médecin) / aux médecins (secrétariat)',
        body: SendIntercomRequest,
        response: { 200: SendIntercomResponse, ...errors },
      },
    }, async (req) => {
      const principal = principalOf(req);
      const [from] = await staffPeople(pool, [principal.sub]);
      if (!from) throw new NotFoundError('Compte');

      let room: string;
      if (req.body.to) {
        // Jamais vers un patient : seulement un membre actif du personnel.
        const [target] = await staffPeople(pool, [req.body.to]);
        if (!target) throw new NotFoundError('Destinataire');
        room = rooms.user(target.userId);
      } else {
        const toRole: UserRole = principal.role === 'secretary' ? 'doctor' : 'secretary';
        room = rooms.role(toRole);
      }

      const recipients = await onlineIn(room, principal.sub);
      const event = { id: randomUUID(), at: new Date().toISOString(), from, message: req.body.message, replyTo: req.body.replyTo ?? null };
      app.io.to(room).except(rooms.user(principal.sub)).emit(INTERCOM_EVENT, event);
      req.log.info({ event: 'intercom.sent', message: req.body.message, direct: !!req.body.to, delivered: recipients.length }, 'intercom message sent');
      return { id: event.id, delivered: recipients.length };
    });
  };
