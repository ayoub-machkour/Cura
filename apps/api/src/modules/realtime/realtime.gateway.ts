/**
 * Passerelle temps réel (Socket.io), voir le contrat dans packages/shared/src/schemas/realtime.ts.
 *
 * Sécurité :
 * - Origin vérifiée AVANT la mise à niveau WebSocket (les WebSockets ne sont pas soumis
 *   à CORS : sans ce contrôle, un site tiers pourrait ouvrir une connexion avec le
 *   cookie de la victime, « Cross-Site WebSocket Hijacking »).
 * - Authentification par le même access token que l'API (cookie httpOnly ou auth.token).
 * - Déconnexion automatique à l'expiration du jeton : le client se reconnecte après refresh.
 * - Abonnements validés par Zod et limités par rôle et en nombre.
 *
 * Multi-instance : adaptateur Redis, un événement émis par une instance atteint les
 * clients connectés à toutes les autres.
 */
import { createAdapter } from '@socket.io/redis-adapter';
import fp from 'fastify-plugin';
import type { Redis } from 'ioredis';
import { Server } from 'socket.io';
import {
  AVAILABILITY_EVENT,
  type AvailabilityEvent,
  REALTIME_PATH,
  type RealtimeEnvelope,
  type SubscribeAck,
  SubscribeRequest,
  DOCUMENT_ADDED_EVENT,
  FAMILY_MEMBER_ADDED_EVENT,
  NOTICE_EVENT,
  type NoticeEvent,
  WAITLIST_OFFERED_EVENT,
  type WaitlistOfferedEvent,
  type FamilyMemberAddedEvent,
  INTERCOM_EVENT,
  type IntercomEvent,
  type DocumentAddedEvent,
} from '@cura/shared';
import { isSessionRevoked, type SessionRevocationStore } from '../../common/security/session-revocation';
import type { AccessTokenService, AuthPrincipal } from '../../common/security/tokens';
import { COOKIE } from '../../http/cookies';

export const rooms = {
  doctor: (doctorId: string) => `doctor:${doctorId}`,
  patient: (patientId: string) => `patient:${patientId}`,
  /** Disponibilités d'un médecin : aucune donnée personnelle, ouvert à tout utilisateur connecté. */
  availability: (doctorId: string) => `availability:${doctorId}`,
  /** Soignants (médecins, stagiaires) : documents ajoutés par les patients (donnée de santé). */
  clinicians: 'clinicians',
  /** Tout le personnel du cabinet : actions des patients sans donnée de santé (proche ajouté…). */
  cabinet: 'cabinet',
  /** Personnel par rôle (appel interne : le médecin appelle le secrétariat, et inversement). */
  role: (role: string) => `role:${role}`,
  /** Toutes les connexions d'un utilisateur (coupure immédiate à la révocation). */
  user: (userId: string) => `user:${userId}`,
};

/** Nombre maximal de salles « médecin » suivies par une connexion. */
export const MAX_SUBSCRIPTIONS = 50;
/** Nombre maximal d'agendas dont une connexion suit les disponibilités. */
export const MAX_AVAILABILITY_WATCH = 20;

interface ClientToServerEvents {
  subscribe: (payload: unknown, ack?: (res: SubscribeAck) => void) => void;
  unsubscribe: (payload: unknown, ack?: (res: SubscribeAck) => void) => void;
  watch_availability: (payload: unknown, ack?: (res: SubscribeAck) => void) => void;
  unwatch_availability: (payload: unknown, ack?: (res: SubscribeAck) => void) => void;
}

type ServerToClientEvents = {
  [K in RealtimeEnvelope['type']]: (event: RealtimeEnvelope) => void;
} & {
  'session.expired': () => void;
  [AVAILABILITY_EVENT]: (event: AvailabilityEvent) => void;
  [DOCUMENT_ADDED_EVENT]: (event: DocumentAddedEvent) => void;
  [FAMILY_MEMBER_ADDED_EVENT]: (event: FamilyMemberAddedEvent) => void;
  [WAITLIST_OFFERED_EVENT]: (event: WaitlistOfferedEvent) => void;
  [NOTICE_EVENT]: (event: NoticeEvent) => void;
  [INTERCOM_EVENT]: (event: IntercomEvent) => void;
};

interface SocketData {
  principal: AuthPrincipal;
  expiresAt: Date;
  /** Patient : son dossier + ceux de ses proches (compte famille). */
  patientIds: string[];
}

export type RealtimeServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

declare module 'fastify' {
  interface FastifyInstance {
    io: RealtimeServer;
  }
}

export interface RealtimeOptions {
  tokens: AccessTokenService;
  allowedOrigins: readonly string[];
  redis: Redis;
  keyPrefix: string;
  /** Dossiers gérés par un compte patient (lui + ses proches). */
  managedPatientIds: (principal: AuthPrincipal) => Promise<string[]>;
  revocations: SessionRevocationStore;
}

const firstHeader = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v?.split(',')[0]?.trim());

/**
 * Origine acceptée pour ouvrir le temps réel (protection contre le détournement de WebSocket par
 * un site tiers, qui viendrait forcément d'une AUTRE origine que le serveur) :
 *  - pas d'Origin : client natif ;
 *  - Origin = le serveur lui-même (même hôte ET même port) : c'est ce qu'envoie l'application
 *    mobile sous Android, quelle que soit l'adresse du serveur (IP du PC qui change, domaine) ;
 *  - sinon : liste blanche stricte (site du cabinet).
 * Un navigateur ne peut pas falsifier Origin ni X-Forwarded-Host sur une connexion WebSocket.
 */
export function originAllowed(origin: string | undefined, requestHost: string | undefined, allowed: ReadonlySet<string>): boolean {
  if (!origin) return true;
  if (allowed.has(origin)) return true;
  if (!requestHost) return false;
  try {
    return new URL(origin).host.toLowerCase() === requestHost.toLowerCase();
  } catch {
    return false;
  }
}

export const realtimeGateway = fp<RealtimeOptions>(
  async (app, { tokens, allowedOrigins, redis, keyPrefix, managedPatientIds, revocations }) => {
    const allowed = new Set(allowedOrigins);
    const log = app.log.child({ module: 'realtime' });

    const io: RealtimeServer = new Server(app.server, {
      path: REALTIME_PATH,
      serveClient: false,
      cors: { origin: [...allowed], credentials: true },
      allowRequest: (req, cb) => {
        const origin = req.headers.origin;
        const ok = originAllowed(origin, firstHeader(req.headers['x-forwarded-host']) ?? req.headers.host, allowed);
        if (!ok) log.warn({ event: 'realtime.origin_rejected', origin }, 'websocket origin rejected');
        cb(null, ok);
      },
      maxHttpBufferSize: 16 * 1024,
      pingInterval: 25_000,
      pingTimeout: 20_000,
    });

    const pub = redis.duplicate();
    const sub = redis.duplicate();
    // L'adaptateur s'abonne sans attendre : connexions prêtes d'abord, sinon un arrêt rapide
    // (tests, redémarrage) ferait échouer ces abonnements sans que personne ne récupère l'erreur.
    await Promise.all([whenReady(pub), whenReady(sub)]);
    io.adapter(createAdapter(pub, sub, { key: `${keyPrefix}socket.io` }));

    io.use(async (socket, next) => {
      const cookieHeader = socket.request.headers.cookie;
      const cookies = cookieHeader ? app.parseCookie(cookieHeader) : {};
      const explicit = socket.handshake.auth?.token;
      const token = typeof explicit === 'string' ? explicit : (cookies[COOKIE.access] ?? '');
      const session = tokens.verifySession(token);
      if (!session) {
        log.info({ event: 'realtime.auth_failed' }, 'websocket authentication failed');
        return next(new Error('UNAUTHORIZED'));
      }
      const revoked = await isSessionRevoked(revocations, session.principal.sub, session.issuedAtMs, (err) =>
        log.warn({ err, event: 'realtime.revocation_check_skipped' }, 'session revocation check skipped (redis unavailable)'),
      );
      if (revoked) {
        log.info({ event: 'realtime.session_revoked', userId: session.principal.sub }, 'websocket rejected: session revoked');
        return next(new Error('SESSION_REVOKED'));
      }
      socket.data.principal = session.principal;
      socket.data.expiresAt = session.expiresAt;
      try {
        socket.data.patientIds = await managedPatientIds(session.principal);
      } catch (err) {
        log.error({ err }, 'realtime: failed to resolve family members');
        return next(new Error('UNAVAILABLE'));
      }
      next();
    });

    io.on('connection', (socket) => {
      const principal = socket.data.principal;
      const slog = log.child({ socketId: socket.id, userId: principal.sub, role: principal.role });

      // Le jeton expire : on coupe, le client se reconnecte avec le cookie rafraîchi.
      const expiry = setTimeout(() => {
        socket.emit('session.expired');
        socket.disconnect(true);
      }, Math.max(socket.data.expiresAt.getTime() - Date.now(), 0));
      expiry.unref();

      // Patient : ses RDV et ceux de ses proches (un parent est notifié pour ses enfants).
      for (const patientId of socket.data.patientIds) void socket.join(rooms.patient(patientId));
      if (principal.role === 'doctor' && principal.did) void socket.join(rooms.doctor(principal.did));
      if (principal.role === 'doctor' || principal.role === 'intern') void socket.join(rooms.clinicians);
      if (principal.role !== 'patient') {
        void socket.join(rooms.cabinet);
        void socket.join(rooms.role(principal.role));
      }
      void socket.join(rooms.user(principal.sub));

      const handle = (action: 'subscribe' | 'unsubscribe') => (payload: unknown, ack?: (res: SubscribeAck) => void) => {
        const reply = (res: SubscribeAck) => (typeof ack === 'function' ? ack(res) : undefined);
        const parsed = SubscribeRequest.safeParse(payload);
        if (!parsed.success) return reply({ ok: false, code: 'VALIDATION_ERROR', message: 'doctorId (UUID) requis' });

        const { doctorId } = parsed.data;
        const allowedToFollow =
          principal.role === 'secretary' ||
          principal.role === 'intern' ||
          (principal.role === 'doctor' && principal.did === doctorId);
        if (!allowedToFollow) {
          slog.warn({ event: 'realtime.subscribe_forbidden', doctorId }, 'subscription denied');
          return reply({ ok: false, code: 'FORBIDDEN', message: 'Accès refusé' });
        }

        const room = rooms.doctor(doctorId);
        if (action === 'subscribe') {
          const current = [...socket.rooms].filter((r) => r.startsWith('doctor:')).length;
          if (!socket.rooms.has(room) && current >= MAX_SUBSCRIPTIONS) {
            return reply({ ok: false, code: 'TOO_MANY_SUBSCRIPTIONS', message: `Maximum ${MAX_SUBSCRIPTIONS} agendas suivis` });
          }
          void socket.join(room);
        } else {
          void socket.leave(room);
        }
        reply({ ok: true });
      };
      socket.on('subscribe', handle('subscribe'));
      socket.on('unsubscribe', handle('unsubscribe'));

      // Disponibilités en direct : tout utilisateur connecté (un patient voit un créneau se libérer).
      const watch = (action: 'watch' | 'unwatch') => (payload: unknown, ack?: (res: SubscribeAck) => void) => {
        const reply = (res: SubscribeAck) => (typeof ack === 'function' ? ack(res) : undefined);
        const parsed = SubscribeRequest.safeParse(payload);
        if (!parsed.success) return reply({ ok: false, code: 'VALIDATION_ERROR', message: 'doctorId (UUID) requis' });
        const room = rooms.availability(parsed.data.doctorId);
        if (action === 'watch') {
          const current = [...socket.rooms].filter((r) => r.startsWith('availability:')).length;
          if (!socket.rooms.has(room) && current >= MAX_AVAILABILITY_WATCH) {
            return reply({ ok: false, code: 'TOO_MANY_SUBSCRIPTIONS', message: `Maximum ${MAX_AVAILABILITY_WATCH} agendas suivis` });
          }
          void socket.join(room);
        } else {
          void socket.leave(room);
        }
        reply({ ok: true });
      };
      socket.on('watch_availability', watch('watch'));
      socket.on('unwatch_availability', watch('unwatch'));

      socket.on('disconnect', (reason) => {
        clearTimeout(expiry);
        slog.debug({ reason }, 'realtime disconnected');
      });
      slog.debug('realtime connected');
    });

    // Révocation (compte désactivé, dossier fusionné) : chaque instance coupe SES connexions de l'utilisateur.
    const unsubscribeRevocations = await revocations.subscribe((userId) => {
      log.info({ event: 'realtime.sessions_closed', userId }, 'closing websocket sessions of revoked user');
      io.local.in(rooms.user(userId)).disconnectSockets(true);
    });

    app.decorate('io', io);

    // Arrêt : on coupe les clients AVANT que Fastify ferme le serveur HTTP.
    app.addHook('preClose', (done) => {
      io.local.disconnectSockets(true);
      done();
    });
    app.addHook('onClose', async () => {
      // io.close() ferme aussi le serveur HTTP, déjà fermé par Fastify : l'erreur éventuelle est sans objet.
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await Promise.allSettled([pub.quit(), sub.quit(), unsubscribeRevocations()]);
    });
  },
  { name: 'realtime-gateway', dependencies: ['@fastify/cookie'] },
);

/** Attend la connexion Redis (5 s au plus : si Redis est absent, l'API démarre quand même, en mode dégradé). */
function whenReady(client: Redis, timeoutMs = 5_000): Promise<void> {
  if (client.status === 'ready') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      client.off('ready', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    timer.unref();
    client.once('ready', done);
  });
}
