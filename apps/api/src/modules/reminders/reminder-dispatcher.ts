/**
 * Worker d'envoi des rappels.
 *
 * - Réserve un lot avec bail (FOR UPDATE SKIP LOCKED) : plusieurs instances, aucun doublon concurrent.
 * - Revérifie le RDV au moment d'envoyer : annulé / déjà arrivé → pas d'email ; déjà commencé → trop tard.
 * - Un email PAR destinataire (jamais d'adresses en copie visible entre proches).
 * - Échec SMTP : nouvel essai avec délai croissant (1, 2, 4, 8 min…), abandon après MAX_ATTEMPTS.
 * - Garantie « au moins une fois » : un arrêt brutal entre l'envoi et l'enregistrement peut
 *   produire un doublon d'email (préférable à un rappel perdu).
 * - Les journaux ne contiennent ni adresse email ni jeton : seulement des identifiants.
 */
import type { Clock } from '../../common/clock';
import type { EmailSender } from '../../infra/email';
import type { AppLogger } from '../../infra/logger';
import type { AppointmentActionTokens } from './action-tokens';
import { buildReminderEmail } from './reminder-email';
import type { ClaimedReminder, RemindersRepository } from './reminders.repository';

export interface ReminderDispatcherConfig {
  intervalMs: number;
  batchSize: number;
  leaseMs: number;
  maxAttempts: number;
  appPublicUrl: string;
  clinicName: string;
}

const ACTIVE = new Set(['scheduled', 'confirmed']);
const ERROR_BACKOFF_MS = 30_000;

/** Délai avant le prochain essai : 1, 2, 4, 8… minutes, plafonné à 1 h. */
export const retryDelayMs = (attemptNumber: number) => Math.min(2 ** (attemptNumber - 1) * 60_000, 3_600_000);

export class ReminderDispatcher {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = true;

  constructor(
    private readonly deps: {
      reminders: RemindersRepository;
      email: EmailSender;
      tokens: AppointmentActionTokens;
      clock: Clock;
      logger: AppLogger;
      config: ReminderDispatcherConfig;
    },
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.deps.logger.info({ intervalMs: this.deps.config.intervalMs }, 'reminder dispatcher started');
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
    this.deps.logger.info('reminder dispatcher stopped');
  }

  /** Traite un lot (public pour les tests : exécution déterministe). Retourne le nombre de rappels traités. */
  async tick(): Promise<number> {
    const { reminders, clock, config } = this.deps;
    const now = clock.now();
    const claimed = await reminders.claimDue(now, new Date(now.getTime() + config.leaseMs), config.batchSize);
    for (const reminder of claimed) await this.process(reminder, now);
    return claimed.length;
  }

  private async process(reminder: ClaimedReminder, now: Date): Promise<void> {
    const { reminders, email, logger } = this.deps;
    const log = logger.child({ reminderId: reminder.id, appointmentId: reminder.appointmentId, kind: reminder.kind });
    try {
      const ctx = await reminders.loadContext(reminder.appointmentId);
      if (!ctx || !ACTIVE.has(ctx.status)) {
        await reminders.markSkipped(reminder.id, 'appointment_inactive');
        log.info({ event: 'reminder.skipped', reason: 'appointment_inactive' }, 'reminder skipped');
        return;
      }
      if (ctx.startsAt <= now) {
        await reminders.markSkipped(reminder.id, 'too_late');
        log.warn({ event: 'reminder.skipped', reason: 'too_late' }, 'reminder skipped: appointment already started');
        return;
      }
      if (ctx.emails.length === 0) {
        await reminders.markSkipped(reminder.id, 'no_recipient');
        log.info({ event: 'reminder.skipped', reason: 'no_recipient' }, 'reminder skipped: no email on file');
        return;
      }

      const message = buildReminderEmail({
        clinicName: this.deps.config.clinicName,
        patientFirstName: ctx.patientFirstName,
        patientLastName: ctx.patientLastName,
        doctorLastName: ctx.doctorLastName,
        serviceLabel: ctx.serviceLabel,
        startsAt: ctx.startsAt,
        timezone: ctx.timezone,
        now,
        confirmUrl: ctx.status === 'scheduled' ? this.actionUrl(ctx.appointmentId, 'confirm', ctx.startsAt) : null,
        cancelUrl: this.actionUrl(ctx.appointmentId, 'cancel', ctx.startsAt),
        manageUrl: `${this.deps.config.appPublicUrl}/rendez-vous`,
      });

      let delivered = 0;
      let lastError: unknown;
      for (const to of ctx.emails) {
        try {
          await email.send({ to, ...message });
          delivered++;
        } catch (err) {
          lastError = err;
        }
      }

      if (delivered > 0) {
        // Envoi partiel : on ne renvoie pas aux destinataires déjà prévenus.
        await reminders.markSent(reminder.id, { email: delivered, push: 0 });
        log.info({ event: 'reminder.sent', recipients: delivered, failed: ctx.emails.length - delivered }, 'reminder sent');
        return;
      }
      await this.retryLater(reminder, now, lastError);
    } catch (err) {
      await this.retryLater(reminder, now, err).catch((e: unknown) => log.error({ err: e }, 'reminder state update failed'));
    }
  }

  private async retryLater(reminder: ClaimedReminder, now: Date, err: unknown): Promise<void> {
    const attempt = reminder.attempts + 1;
    const retryAt = attempt >= this.deps.config.maxAttempts ? null : new Date(now.getTime() + retryDelayMs(attempt));
    const message = err instanceof Error ? err.message : String(err);
    await this.deps.reminders.markFailedAttempt(reminder.id, message, retryAt);
    this.deps.logger[retryAt ? 'warn' : 'error'](
      { event: retryAt ? 'reminder.retry_scheduled' : 'reminder.failed', reminderId: reminder.id, attempt, retryAt, error: message },
      retryAt ? 'reminder delivery failed, will retry' : 'reminder delivery failed permanently',
    );
  }

  /** Lien vers la PAGE d'action de l'app (jamais une action directe). Expire au début du RDV. */
  private actionUrl(appointmentId: string, action: 'confirm' | 'cancel', expiresAt: Date): string {
    const token = this.deps.tokens.sign(appointmentId, action, expiresAt);
    return `${this.deps.config.appPublicUrl}/rendez-vous/action?token=${encodeURIComponent(token)}`;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.loop();
    }, delayMs);
  }

  private async loop(): Promise<void> {
    try {
      const processed = await this.tick();
      this.schedule(processed === this.deps.config.batchSize ? 0 : this.deps.config.intervalMs);
    } catch (err) {
      this.deps.logger.error({ err }, 'reminder dispatcher tick failed — retrying');
      this.schedule(ERROR_BACKOFF_MS);
    }
  }
}
