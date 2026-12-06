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
import type { PushSender } from '../../infra/push';
import type { PushRepository } from '../push/push.repository';
import { directionsLinks, type Locale } from '@cura/shared';
import { buildReminderEmail, type RenderedEmail } from './reminder-email';
import { buildReminderPush } from './reminder-push';
import type { ClaimedReminder, RemindersRepository } from './reminders.repository';

export interface ReminderDispatcherConfig {
  intervalMs: number;
  batchSize: number;
  leaseMs: number;
  maxAttempts: number;
  appPublicUrl: string;
  /** Nom du cabinet (saisi à l'installation). */
  clinicName: () => Promise<string>;
  pushEnabled: boolean;
}

/** Expo recommande de lire les accusés ~15 min après l'envoi ; il les conserve 24 h. */
export const RECEIPT_DELAY_MS = 15 * 60_000;
const RECEIPT_RETENTION_MS = 24 * 3_600_000;
const RECEIPT_BATCH = 1000;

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
      push: PushSender;
      pushDevices: PushRepository;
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
    await this.checkPushReceipts(now);
    return claimed.length;
  }

  /**
   * Accusés de réception Expo : un appareil désinstallé est souvent signalé à ce stade.
   * On le désactive pour ne plus lui écrire. Les accusés jamais disponibles sont oubliés après 24 h.
   */
  async checkPushReceipts(now: Date): Promise<void> {
    if (!this.deps.config.pushEnabled) return;
    const { pushDevices, push, logger } = this.deps;
    try {
      const due = await pushDevices.dueReceipts(new Date(now.getTime() - RECEIPT_DELAY_MS), RECEIPT_BATCH);
      if (due.length === 0) return;
      const receipts = await push.getReceipts(due.map((r) => r.ticketId));
      const unregistered = due.filter((r) => {
        const receipt = receipts.get(r.ticketId);
        return receipt !== undefined && !receipt.ok && receipt.deviceNotRegistered;
      });
      await pushDevices.disable(unregistered.map((r) => r.tokenId));
      const done = due.filter((r) => receipts.has(r.ticketId) || now.getTime() - r.createdAt.getTime() > RECEIPT_RETENTION_MS);
      await pushDevices.deleteReceipts(done.map((r) => r.ticketId));
      if (unregistered.length > 0) logger.info({ event: 'push.devices_disabled', count: unregistered.length }, 'uninstalled devices disabled');
    } catch (err) {
      logger.warn({ err }, 'push receipts check failed (will retry next tick)');
    }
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
      const devices = this.deps.config.pushEnabled ? ctx.pushTokens : [];
      if (ctx.emails.length === 0 && devices.length === 0) {
        await reminders.markSkipped(reminder.id, 'no_recipient');
        log.info({ event: 'reminder.skipped', reason: 'no_recipient' }, 'reminder skipped: no email and no device');
        return;
      }

      const emailInput = {
        clinicName: await this.deps.config.clinicName(),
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
        cabinetAddress: ctx.cabinetAddress,
        directions: ctx.cabinetLocation && directionsLinks(ctx.cabinetLocation),
        coverage: ctx.coverage,
      };
      // Chaque destinataire dans sa langue (français ou darija).
      const messages = new Map<Locale, RenderedEmail>();
      const messageFor = (locale: Locale) => {
        let m = messages.get(locale);
        if (!m) {
          // Les liens ouvrent la page dans la langue du destinataire.
          const lang = (url: string) => `${url}${url.includes('?') ? '&' : '?'}lang=${locale}`;
          const input = {
            ...emailInput,
            confirmUrl: emailInput.confirmUrl && lang(emailInput.confirmUrl),
            cancelUrl: lang(emailInput.cancelUrl),
            manageUrl: lang(emailInput.manageUrl),
          };
          messages.set(locale, (m = buildReminderEmail(input, locale)));
        }
        return m;
      };

      let emailDelivered = 0;
      let lastError: unknown;
      for (const { email: to, locale } of ctx.emails) {
        try {
          await email.send({ to, ...messageFor(locale) });
          emailDelivered++;
        } catch (err) {
          lastError = err;
        }
      }

      let pushDelivered = 0;
      if (devices.length > 0) {
        const pushInput = {
          appointmentId: ctx.appointmentId,
          kind: reminder.kind,
          patientFirstName: ctx.patientFirstName,
          doctorLastName: ctx.doctorLastName,
          startsAt: ctx.startsAt,
          timezone: ctx.timezone,
          now,
          canConfirm: ctx.status === 'scheduled',
          coverage: ctx.coverage,
        };
        try {
          const tickets = await this.deps.push.send(devices.map((d) => ({ to: d.token, ...buildReminderPush(pushInput, d.locale) })));
          const accepted: { ticketId: string; tokenId: string }[] = [];
          const gone: string[] = [];
          tickets.forEach((ticket, i) => {
            const device = devices[i]!;
            if (ticket.ok) accepted.push({ ticketId: ticket.ticketId, tokenId: device.id });
            else if (ticket.deviceNotRegistered) gone.push(device.id);
          });
          pushDelivered = accepted.length;
          await this.deps.pushDevices.addPendingReceipts(accepted, now);
          await this.deps.pushDevices.disable(gone);
        } catch (err) {
          lastError = err;
          log.warn({ err: { message: err instanceof Error ? err.message : String(err) } }, 'push channel failed');
        }
      }

      if (emailDelivered + pushDelivered > 0) {
        // Au moins un canal a abouti : on ne renvoie pas (pas de doublon pour ceux déjà prévenus).
        await reminders.markSent(reminder.id, { email: emailDelivered, push: pushDelivered });
        log.info(
          { event: 'reminder.sent', email: emailDelivered, push: pushDelivered, emailFailed: ctx.emails.length - emailDelivered, pushFailed: devices.length - pushDelivered },
          'reminder sent',
        );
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
      this.deps.logger.error({ err }, 'reminder dispatcher tick failed · retrying');
      this.schedule(ERROR_BACKOFF_MS);
    }
  }
}
