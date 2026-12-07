/**
 * Construction de l'application Fastify (sans démarrer le serveur) :
 * réutilisée telle quelle par les tests via `app.inject()`.
 */
import { randomUUID } from 'node:crypto';
import Fastify, { LogController } from 'fastify';
import { z } from 'zod';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Container } from './container';
import { authGuard } from './http/auth-guard';
import { errorHandling } from './http/error-handler';
import { security } from './http/security';
import { swaggerDocs } from './http/swagger';
import { appointmentTypesRoutes } from './modules/appointment-types/appointment-types.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { nativeAuthRoutes } from './modules/auth/native-auth.routes';
import { teamRoutes } from './modules/team/team.routes';
import { intercomRoutes } from './modules/intercom/intercom.routes';
import { bookingRoutes } from './modules/booking/booking.routes';
import { doctorsRoutes } from './modules/doctors/doctors.routes';
import { delayRoutes } from './modules/visits/delay.routes';
import { closuresRoutes } from './modules/closures/closures.routes';
import { healthRoutes } from './modules/health/health.routes';
import { patientsRoutes } from './modules/patients/patients.routes';
import { familyRoutes } from './modules/family/family.routes';
import { consultationsRoutes } from './modules/consultations/consultations.routes';
import { medicalDocumentsRoutes } from './modules/medical-documents/medical-documents.routes';
import { billingRoutes } from './modules/billing/billing.routes';
import { documentsRoutes } from './modules/documents/documents.routes';
import { healthProfileRoutes } from './modules/health-profile/health-profile.routes';
import { medicalRoutes } from './modules/medical/medical.routes';
import { onboardingRoutes } from './modules/onboarding/onboarding.routes';
import { practiceRoutes } from './modules/practice/practice.routes';
import { publicRoutes } from './modules/public/public.routes';
import { pushRoutes } from './modules/push/push.routes';
import { notificationsRoutes } from './modules/notifications/notifications.routes';
import { queueRoutes } from './modules/queue/queue.routes';
import { statsRoutes } from './modules/stats/stats.routes';
import { waitlistRoutes } from './modules/waitlist/waitlist.routes';
import { privacyRoutes } from './modules/privacy/privacy.routes';
import { passwordResetRoutes } from './modules/auth/password-reset.routes';
import { recordsRoutes } from './modules/records/records.routes';
import { remindersRoutes } from './modules/reminders/reminders.routes';
import { realtimeGateway } from './modules/realtime/realtime.gateway';
import { slotsRoutes } from './modules/slots/slots.routes';
import { usersRoutes } from './modules/users/users.routes';
import { visitsRoutes, walkInRoutes } from './modules/visits/visits.routes';

export const API_PREFIX = '/api/v1';

const ApiInfo = z.object({
  name: z.string(),
  version: z.string(),
  docs: z.string().nullable(),
  health: z.object({ live: z.string(), ready: z.string() }),
});
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export async function buildApp(c: Container) {
  const { env } = c;

  const app = Fastify({
    loggerInstance: c.logger,
    // Corrélation : on réutilise l'x-request-id posé par Nginx (s'il est sain), sinon on en crée un.
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
    },
    logController: new LogController({ requestIdLogLabel: 'reqId' }),
    // IP client réelle derrière Nginx (rate limit, logs) : on ne fait confiance qu'aux N premiers sauts.
    trustProxy: (_address: string, hop: number) => hop < env.TRUST_PROXY_HOPS,
    bodyLimit: 100 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  // Toute route déclarant un schéma Zod est validée (entrée) et sérialisée (sortie) avec lui.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Beaucoup de clients (axios, fetch avec en-têtes par défaut) envoient « content-type: application/json »
  // avec un corps vide sur un POST sans données : on le traite comme « pas de corps ».
  // Le reste passe par l'analyseur JSON sécurisé de Fastify (rejet de __proto__ / constructor).
  const secureJsonParser = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, null);
    secureJsonParser(req, text, done);
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (req.url.startsWith(API_PREFIX)) reply.header('cache-control', 'no-store'); // données de santé : jamais en cache
  });

  await app.register(errorHandling, { alerts: c.opsAlerts });

  await app.register(security, { env, redis: c.redis });
  await app.register(authGuard, { tokens: c.accessTokens, revocations: c.revocations });
  if (env.SWAGGER_ENABLED) await app.register(swaggerDocs);

  await app.register(realtimeGateway, {
    tokens: c.accessTokens,
    allowedOrigins: env.CORS_ORIGINS,
    redis: c.redis,
    keyPrefix: env.REDIS_KEY_PREFIX,
    managedPatientIds: (principal) => c.access.managedPatientIds(principal),
    revocations: c.revocations,
  });

  await app.register(healthRoutes({ pool: c.pool, redis: c.redis }));

  // Versioning : toutes les routes métier sous /api/v1. Une v2 cohabitera sans casser les clients existants.
  const cookieConfig = { secure: env.COOKIE_SECURE, domain: env.COOKIE_DOMAIN };
  await app.register(
    async (v1) => {
      // Point d'entrée de découverte : GET /api/v1 indique où trouver la doc et les sondes.
      v1.withTypeProvider<ZodTypeProvider>().get('/', {
        schema: { tags: ['health'], summary: 'Informations sur l’API', security: [], response: { 200: ApiInfo } },
      }, async () => ({
        name: 'Cura API',
        version: 'v1',
        docs: env.SWAGGER_ENABLED ? '/docs' : null,
        health: { live: '/health/live', ready: '/health/ready' },
      }));

      await v1.register(authRoutes(c.services.auth, cookieConfig, env.RATE_LIMIT_AUTH_MAX));
      await v1.register(nativeAuthRoutes(c.services.auth, c.services.onboarding, env.RATE_LIMIT_AUTH_MAX));
      await v1.register(passwordResetRoutes(c.services.passwordReset, env.RATE_LIMIT_AUTH_MAX));
      await v1.register(patientsRoutes(c.services.patients));
      await v1.register(doctorsRoutes(c.services.doctors, c.mapsLinks));
      await v1.register(delayRoutes(c.services.delayNotices));
      await v1.register(closuresRoutes(c.services.closures));
      await v1.register(appointmentTypesRoutes(c.services.appointmentTypes));
      await v1.register(slotsRoutes(c.services.slots));
      await v1.register(bookingRoutes(c.services.booking));
      await v1.register(visitsRoutes(c.services.visits));
      await v1.register(walkInRoutes(c.services.visits));
      await v1.register(queueRoutes(c.services.queue));
      await v1.register(statsRoutes(c.services.stats));
      await v1.register(waitlistRoutes(c.services.waitlist));
      await v1.register(privacyRoutes(c.services.privacy));
      await v1.register(onboardingRoutes(c.services.onboarding, cookieConfig, env.RATE_LIMIT_AUTH_MAX));
      await v1.register(familyRoutes(c.services.family, c.services.onboarding));
      await v1.register(medicalRoutes(c.services.medical));
      await v1.register(healthProfileRoutes(c.services.healthProfile));
      await v1.register(documentsRoutes(c.services.documents));
      await v1.register(consultationsRoutes(c.services.consultations));
      await v1.register(medicalDocumentsRoutes(c.services.medicalDocuments));
      await v1.register(billingRoutes(c.services.billing));
      await v1.register(usersRoutes(c.services.users));
      await v1.register(pushRoutes(c.services.push));
      await v1.register(notificationsRoutes(c.services.notifications));
      await v1.register(publicRoutes(c.services.public, env.RATE_LIMIT_PUBLIC_MAX, (id) => c.services.doctors.profile(id)));
      await v1.register(recordsRoutes(c.services.records));
      await v1.register(teamRoutes(c.services.team));
      await v1.register(practiceRoutes(c.services.practice));
      await v1.register(intercomRoutes(c.pool));
      await v1.register(remindersRoutes(c.services.reminders, env.RATE_LIMIT_PUBLIC_MAX));
    },
    { prefix: API_PREFIX },
  );

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
