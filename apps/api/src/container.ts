/**
 * Composition root : le SEUL endroit qui instancie et câble les dépendances.
 * Les classes reçoivent leurs dépendances par constructeur (injection) ;
 * les tests remplacent ce qu'ils veulent sans framework d'injection.
 */
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { type Clock, systemClock } from './common/clock';
import { type PasswordHasher, ScryptPasswordHasher } from './common/security/password-hasher';
import { RedisSessionRevocationStore, type SessionRevocationStore } from './common/security/session-revocation';
import { AccessTokenService } from './common/security/tokens';
import type { Env } from './config/env';
import { createPool } from './infra/db/pool';
import { DiskDocumentStorage } from './infra/document-storage';
import { TransactionManager } from './infra/db/transaction';
import type { AppLogger } from './infra/logger';
import { createRedis } from './infra/redis';
import { ActivityRepository } from './modules/activity/activity.repository';
import { AppointmentTypesRepository } from './modules/appointment-types/appointment-types.repository';
import { AppointmentTypesService } from './modules/appointment-types/appointment-types.service';
import { AuthRepository } from './modules/auth/auth.repository';
import { AuthService } from './modules/auth/auth.service';
import { BookingRepository } from './modules/booking/booking.repository';
import { BookingService } from './modules/booking/booking.service';
import type { SlotHoldStore } from './modules/booking/booking.ports';
import { RedisSlotHoldStore } from './modules/booking/slot-hold.store';
import { PracticeAccessResolver } from './modules/team/practice-access';
import { TeamRepository } from './modules/team/team.repository';
import { PracticeRepository } from './modules/practice/practice.repository';
import { PracticeService } from './modules/practice/practice.service';
import { TeamService } from './modules/team/team.service';
import { DoctorProfileRepository } from './modules/doctors/doctor-profile.repository';
import { DoctorsRepository } from './modules/doctors/doctors.repository';
import { DoctorsService } from './modules/doctors/doctors.service';
import { PatientsRepository } from './modules/patients/patients.repository';
import { PatientsService } from './modules/patients/patients.service';
import { FamilyRepository } from './modules/family/family.repository';
import { FamilyService } from './modules/family/family.service';
import { PatientAccess } from './modules/family/patient-access';
import { ConsultationsRepository } from './modules/consultations/consultations.repository';
import { ConsultationsService } from './modules/consultations/consultations.service';
import { MedicalDocumentsRepository } from './modules/medical-documents/medical-documents.repository';
import { MedicalDocumentsService } from './modules/medical-documents/medical-documents.service';
import { BillingRepository } from './modules/billing/billing.repository';
import { BillingService } from './modules/billing/billing.service';
import { DocumentsRepository } from './modules/documents/documents.repository';
import { DocumentsService } from './modules/documents/documents.service';
import { HealthProfileRepository } from './modules/health-profile/health-profile.repository';
import { HealthProfileService } from './modules/health-profile/health-profile.service';
import { MedicalRepository } from './modules/medical/medical.repository';
import { MedicalService } from './modules/medical/medical.service';
import { OnboardingRepository } from './modules/onboarding/onboarding.repository';
import { OnboardingService } from './modules/onboarding/onboarding.service';
import { PublicService } from './modules/public/public.service';
import { RecordsRepository } from './modules/records/records.repository';
import { AppointmentActionTokens } from './modules/reminders/action-tokens';
import { RemindersRepository } from './modules/reminders/reminders.repository';
import { RemindersService } from './modules/reminders/reminders.service';
import { type EmailSender, SmtpEmailSender } from './infra/email';
import { OpsAlerts } from './infra/ops-alerts';
import { MapsLinkResolver } from './infra/maps-link';
import { DisabledPushSender, ExpoPushSender, type PushSender } from './infra/push';
import { PushRepository } from './modules/push/push.repository';
import { PushService } from './modules/push/push.service';
import { RecordsService } from './modules/records/records.service';
import { QueueRepository } from './modules/queue/queue.repository';
import { QueueService } from './modules/queue/queue.service';
import { StatsRepository } from './modules/stats/stats.repository';
import { StatsService } from './modules/stats/stats.service';
import { WaitlistRepository } from './modules/waitlist/waitlist.repository';
import { WaitlistService } from './modules/waitlist/waitlist.service';
import { PrivacyRepository } from './modules/privacy/privacy.repository';
import { PrivacyService } from './modules/privacy/privacy.service';
import { PasswordResetService } from './modules/auth/password-reset.service';
import { LoginCodeRepository } from './modules/auth/login-code.repository';
import { LoginCodeService } from './modules/auth/login-code.service';
import { OutboxRepository } from './modules/realtime/outbox.repository';
import { SlotsRepository } from './modules/slots/slots.repository';
import { SlotsService } from './modules/slots/slots.service';
import { UsersRepository } from './modules/users/users.repository';
import { UsersService } from './modules/users/users.service';
import { VisitsService } from './modules/visits/visits.service';
import { VisitNotifier } from './modules/reminders/visit-push';
import { CareNotices } from './modules/notifications/care-notices';
import { DelayNotices } from './modules/visits/delay-notices';
import { ClosuresService } from './modules/closures/closures.service';
import { NotificationsRepository } from './modules/notifications/notifications.repository';
import { NotificationsService } from './modules/notifications/notifications.service';

export interface ContainerOverrides {
  pool?: Pool;
  redis?: Redis;
  clock?: Clock;
  hasher?: PasswordHasher;
  holds?: SlotHoldStore;
  revocations?: SessionRevocationStore;
  email?: EmailSender;
  push?: PushSender;
  mapsLinks?: MapsLinkResolver;
}

export function createContainer(env: Env, logger: AppLogger, overrides: ContainerOverrides = {}) {
  const pool = overrides.pool ?? createPool(env, logger);
  const redis = overrides.redis ?? createRedis(env, logger);
  const clock = overrides.clock ?? systemClock;
  const tx = new TransactionManager(pool);

  // Repositories (SQL)
  const authRepo = new AuthRepository(pool);
  // Journal d'activité du cabinet (écrit dans la transaction de chaque action).
  const activity = new ActivityRepository(pool);
  const patientsRepo = new PatientsRepository(pool);
  const doctorsRepo = new DoctorsRepository(pool);
  const typesRepo = new AppointmentTypesRepository(pool);
  const slotsRepo = new SlotsRepository(pool);
  const notificationsRepo = new NotificationsRepository(pool);
  const bookingRepo = new BookingRepository(pool, notificationsRepo);
  const queueRepo = new QueueRepository(pool);
  const outboxRepo = new OutboxRepository(pool);
  const onboardingRepo = new OnboardingRepository(pool);
  const familyRepo = new FamilyRepository(pool);
  const medicalRepo = new MedicalRepository(pool);
  const healthProfileRepo = new HealthProfileRepository(pool);
  const documentsRepo = new DocumentsRepository(pool);
  const consultationsRepo = new ConsultationsRepository(pool);
  const medicalDocumentsRepo = new MedicalDocumentsRepository(pool);
  const billingRepo = new BillingRepository(pool);
  const documentStorage = new DiskDocumentStorage(env.DOCUMENTS_DIR);
  const usersRepo = new UsersRepository(pool);
  const recordsRepo = new RecordsRepository(pool);
  const remindersRepo = new RemindersRepository(pool);
  const actionTokens = new AppointmentActionTokens(env.EMAIL_ACTION_SECRET);
  const email = overrides.email ?? new SmtpEmailSender(env, env.EMAIL_FROM);
  // Erreurs inattendues signalées par email au responsable (si une adresse est configurée).
  const opsAlerts = env.ALERT_EMAIL_TO
    ? new OpsAlerts({
        email,
        alertTo: env.ALERT_EMAIL_TO,
        clinicName: 'Cura',
        log: (event, data) => logger.info({ event, ...data }, event),
      })
    : null;
  const pushRepo = new PushRepository(pool);
  const push = overrides.push ?? (env.PUSH_ENABLED ? new ExpoPushSender(env.EXPO_PUSH_URL, env.EXPO_ACCESS_TOKEN) : new DisabledPushSender());

  // Règle d'accès unique (patient : soi + proches ; médecin : son agenda ; secrétariat : tout).
  const access = new PatientAccess(familyRepo);

  // Sécurité
  const hasher = overrides.hasher ?? new ScryptPasswordHasher();
  const accessTokens = new AccessTokenService({
    secret: env.JWT_ACCESS_SECRET,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    ttlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
  });
  const holds = overrides.holds ?? new RedisSlotHoldStore(redis);
  // Conservé un peu plus longtemps que la durée de vie d'un access token.
  const revocations =
    overrides.revocations ??
    new RedisSessionRevocationStore(redis, (env.ACCESS_TOKEN_TTL_SECONDS + 60) * 1000, `${env.REDIS_KEY_PREFIX}session-revoked`);

  // Équipe : titulaire et accès temporaires (remplaçant, stagiaire).
  const teamRepo = new TeamRepository(pool);
  const practiceRepo = new PracticeRepository(pool);
  const practiceAccess = new PracticeAccessResolver({ doctors: doctorsRepo, team: teamRepo, clock });

  // Jours fériés et congés. L'annulation passe par la réservation (le patient reçoit des excuses).
  const closures: ClosuresService = new ClosuresService({
    pool,
    tx,
    slots: slotsRepo,
    doctors: doctorsRepo,
    clock,
    logger: logger.child({ module: 'closures' }),
    cancel: (appointmentId, principal, reason): Promise<unknown> => coreServices.booking.cancel(appointmentId, principal, reason),
  });

  // Liste d'attente : une place libérée est proposée au prochain inscrit.
  const waitlistRepo = new WaitlistRepository(pool);
  const waitlist = new WaitlistService({
    tx,
    repo: waitlistRepo,
    slots: slotsRepo,
    doctors: doctorsRepo,
    types: typesRepo,
    access,
    push,
    pushDevices: pushRepo,
    pushEnabled: env.PUSH_ENABLED,
    clock,
    logger: logger.child({ module: 'waitlist' }),
    config: { minLeadMinutes: env.BOOKING_MIN_LEAD_MINUTES, sweepIntervalMs: 60_000 },
    closures,
  });

  // Notifications du parcours de visite (appel, fin, excuses pour le retard).
  const visitNotifier = new VisitNotifier({ reminders: remindersRepo, push, pushDevices: pushRepo, enabled: env.PUSH_ENABLED, logger: logger.child({ module: 'visits' }) });
  // Document rédigé ou résumé de consultation : le patient est prévenu (cloche et téléphone).
  const careNotices = new CareNotices({ notifications: notificationsRepo, pushDevices: pushRepo, push, enabled: env.PUSH_ENABLED, logger: logger.child({ module: 'care-notices' }) });

  // Double vérification du personnel (code par email après le mot de passe).
  const loginCodes: LoginCodeService | null = env.LOGIN_CODE_REQUIRED
    ? new LoginCodeService({
        tx,
        repo: new LoginCodeRepository(pool),
        email,
        clinicName: (): Promise<string> => coreServices.practice.name(),
        logger: logger.child({ module: 'auth' }),
      })
    : null;

  // Services (logique métier)
  const coreServices = {
    auth: new AuthService({
      tx,
      auth: authRepo,
      patients: patientsRepo,
      records: recordsRepo,
      hasher,
      accessTokens,
      access: practiceAccess,
      revocations,
      loginCodes,
      refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      logger: logger.child({ module: 'auth' }),
    }),
    patients: new PatientsService({ tx, repo: patientsRepo, activity, logger: logger.child({ module: 'patients' }) }),
    doctors: new DoctorsService(doctorsRepo, logger.child({ module: 'doctors' }), { repo: new DoctorProfileRepository(pool), tx }),
    appointmentTypes: new AppointmentTypesService({ tx, repo: typesRepo, activity, logger: logger.child({ module: 'appointment-types' }) }),
    slots: new SlotsService({
      tx,
      slots: slotsRepo,
      doctors: doctorsRepo,
      types: typesRepo,
      clock,
      logger: logger.child({ module: 'slots' }),
      minLeadMinutes: env.BOOKING_MIN_LEAD_MINUTES,
      managedPatientIds: (principal) => access.managedPatientIds(principal),
      closedDays: (doctorId, from, to, db): Promise<string[]> => closures.closedDays(doctorId, from, to, db),
    }),
    booking: new BookingService({
      tx,
      appointments: bookingRepo,
      slots: slotsRepo,
      types: typesRepo,
      holds,
      access,
      waitlist: {
        isOfferedToOthers: (slotId, patientId, db) => waitlistRepo.offeredToOthers(slotId, [patientId], clock.now(), db),
        onBooked: (patientId, doctorId, slotId, startsAt, db) => waitlistRepo.markBooked(patientId, doctorId, slotId, startsAt, db),
        onSlotFreed: (slotId, db) => waitlist.offerFreedSlot(slotId, db),
        notify: (offer) => waitlist.notify(offer as NonNullable<Awaited<ReturnType<WaitlistService['offerFreedSlot']>>>),
      },
      reminders: remindersRepo,
      activity,
      clock,
      logger: logger.child({ module: 'booking' }),
      notifier: visitNotifier,
      closures,
      config: {
        lockTimeoutMs: env.BOOKING_LOCK_TIMEOUT_MS,
        minLeadMinutes: env.BOOKING_MIN_LEAD_MINUTES,
        holdTtlSeconds: env.BOOKING_HOLD_TTL_SECONDS,
        alternativesCount: 3,
        maxActivePerPatient: env.BOOKING_MAX_ACTIVE_PER_PATIENT,
      },
    }),
    visits: new VisitsService({
      tx,
      appointments: bookingRepo,
      doctors: doctorsRepo,
      types: typesRepo,
      access,
      activity,
      clock,
      logger: logger.child({ module: 'visits' }),
      notifier: visitNotifier,
    }),
    delayNotices: new DelayNotices({ pool, clock, notifier: visitNotifier, logger: logger.child({ module: 'visits' }), config: { sweepIntervalMs: 60_000 } }),
    closures,
    queue: new QueueService(queueRepo, clock, access),
    stats: new StatsService(new StatsRepository(pool)),
    waitlist,
    family: new FamilyService({
      tx,
      family: familyRepo,
      patients: patientsRepo,
      users: authRepo,
      records: recordsRepo,
      notifications: notificationsRepo,
      logger: logger.child({ module: 'family' }),
    }),
    push: new PushService({ tx, repo: pushRepo, logger: logger.child({ module: 'push' }) }),
    notifications: new NotificationsService({ notifications: notificationsRepo, access }),
    reminders: new RemindersService({
      tx,
      tokens: actionTokens,
      reminders: remindersRepo,
      appointments: bookingRepo,
      clock,
      logger: logger.child({ module: 'reminders' }),
    }),
    records: new RecordsService({
      tx,
      records: recordsRepo,
      medical: medicalRepo,
      healthProfile: healthProfileRepo,
      documents: documentsRepo,
      consultations: consultationsRepo,
      medicalDocuments: medicalDocumentsRepo,
      billing: billingRepo,
      patients: patientsRepo,
      revocations,
      clock,
      logger: logger.child({ module: 'records' }),
    }),
    medical: new MedicalService({ tx, repo: medicalRepo, activity, access, logger: logger.child({ module: 'medical' }) }),
    healthProfile: new HealthProfileService({ tx, repo: healthProfileRepo, medical: medicalRepo, activity, access, logger: logger.child({ module: 'health-profile' }) }),
    documents: new DocumentsService({
      tx,
      repo: documentsRepo,
      medical: medicalRepo,
      activity,
      notifications: notificationsRepo,
      access,
      storage: documentStorage,
      logger: logger.child({ module: 'documents' }),
      limits: { maxFileBytes: env.DOCUMENT_MAX_BYTES, quotaBytes: env.DOCUMENT_QUOTA_BYTES },
    }),
    consultations: new ConsultationsService({
      tx,
      repo: consultationsRepo,
      documents: documentsRepo,
      medicalDocuments: medicalDocumentsRepo,
      medical: medicalRepo,
      activity,
      access,
      clock,
      logger: logger.child({ module: 'consultations' }),
      notices: careNotices,
    }),
    medicalDocuments: new MedicalDocumentsService({
      tx,
      repo: medicalDocumentsRepo,
      medical: medicalRepo,
      activity,
      access,
      clock,
      logger: logger.child({ module: 'medical-documents' }),
      notices: careNotices,
    }),
    billing: new BillingService({ tx, repo: billingRepo, activity, clock, notifications: notificationsRepo, notices: careNotices, logger: logger.child({ module: 'billing' }) }),
    users: new UsersService({ users: usersRepo }),
    team: new TeamService({
      tx,
      team: teamRepo,
      doctors: doctorsRepo,
      auth: authRepo,
      users: usersRepo,
      hasher,
      access: practiceAccess,
      activity,
      revocations,
      clock,
      logger: logger.child({ module: 'team' }),
    }),
    practice: new PracticeService({ tx, repo: practiceRepo, doctors: doctorsRepo, auth: authRepo, hasher, logger: logger.child({ module: 'practice' }) }),
  };
  // Services qui dépendent d'autres services.
  const services = {
    ...coreServices,
    public: new PublicService({ doctors: doctorsRepo, types: typesRepo, slots: coreServices.slots }),
    onboarding: new OnboardingService({
      tx,
      onboarding: onboardingRepo,
      family: familyRepo,
      notifications: notificationsRepo,
      documents: documentsRepo,
      storage: documentStorage,
      patients: patientsRepo,
      users: authRepo,
      auth: coreServices.auth,
      hasher,
      activity,
      revocations,
      email,
      clinicName: () => coreServices.practice.name(),
      clock,
      logger: logger.child({ module: 'onboarding' }),
    }),
    passwordReset: new PasswordResetService({
      tx,
      auth: authRepo,
      hasher,
      email,
      revocations,
      appPublicUrl: env.APP_PUBLIC_URL,
      clinicName: () => coreServices.practice.name(),
      logger: logger.child({ module: 'auth' }),
    }),
    privacy: new PrivacyService({
      tx,
      repo: new PrivacyRepository(pool),
      hasher,
      email,
      revocations,
      clock,
      logger: logger.child({ module: 'privacy' }),
      clinicName: () => coreServices.practice.name(),
      config: { sweepIntervalMs: 3_600_000 },
    }),
  };

  return {
    env,
    logger,
    pool,
    redis,
    accessTokens,
    tx,
    clock,
    access,
    revocations,
    email,
    opsAlerts,
    push,
    mapsLinks: overrides.mapsLinks ?? new MapsLinkResolver(),
    actionTokens,
    repositories: { auth: authRepo, patients: patientsRepo, outbox: outboxRepo, reminders: remindersRepo, push: pushRepo, consultations: consultationsRepo },
    hasher,
    services,
    async close() {
      await opsAlerts?.flush();
      await Promise.allSettled([pool.end(), redis.quit(), email.close()]);
    },
  };
}

export type Container = ReturnType<typeof createContainer>;
