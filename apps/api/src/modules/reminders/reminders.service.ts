/**
 * Actions depuis l'email de rappel (« Confirmer » / « Annuler ») et suivi des rappels.
 *
 * Mêmes règles métier que dans l'application : machine à états pour la confirmation,
 * règle d'annulation du patient (RDV futur, réservé ou confirmé). Actions idempotentes :
 * un second clic, ou le lien du second email, répond « déjà fait » sans rien modifier.
 */
import type { AppointmentActionPreview, AppointmentActionResult, ReminderDto } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BadRequestError, BusinessRuleError, ConflictError, GoneError, NotFoundError } from '../../common/errors';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { BookingRepository } from '../booking/booking.repository';
import { CANCELLABLE_BY_PATIENT, toAppointmentDto } from '../booking/booking.service';
import { checkTransition } from '../visits/visit-state-machine';
import type { AppointmentActionTokens } from './action-tokens';
import type { RemindersRepository } from './reminders.repository';

const CANCEL_REASON = 'Annulé par le patient depuis l’email de rappel';

interface Deps {
  tx: TransactionManager;
  tokens: AppointmentActionTokens;
  reminders: RemindersRepository;
  appointments: BookingRepository;
  clock: Clock;
  logger: AppLogger;
}

export class RemindersService {
  constructor(private readonly deps: Deps) {}

  /** Récapitulatif affiché par la page de l'app AVANT l'action (lecture seule). */
  async preview(token: string): Promise<AppointmentActionPreview> {
    const { appointmentId, action } = this.verify(token);
    const ctx = await this.deps.reminders.loadContext(appointmentId);
    if (!ctx) throw new NotFoundError('Rendez-vous');
    const reason = this.blockingReason(action, ctx.status, ctx.startsAt);
    return {
      action,
      appointment: {
        id: ctx.appointmentId,
        status: ctx.status,
        startsAt: ctx.startsAt.toISOString(),
        patientFirstName: ctx.patientFirstName,
        doctorName: `Dr ${ctx.doctorLastName}`,
        serviceLabel: ctx.serviceLabel,
        timezone: ctx.timezone,
      },
      canApply: reason === null,
      reason,
    };
  }

  /** Applique l'action (clic sur le bouton de la page). */
  async apply(token: string): Promise<AppointmentActionResult> {
    const { appointmentId, action } = this.verify(token);
    const { tx, appointments, reminders, clock, logger } = this.deps;
    const now = clock.now();

    const result = await tx.run(async (db) => {
      const appt = await appointments.lockForTransition(appointmentId, now, db);
      if (!appt) throw new NotFoundError('Rendez-vous');
      if (this.isAlreadyDone(action, appt.status)) return { status: appt.status, alreadyDone: true };

      const reason = this.blockingReason(action, appt.status, appt.startsAt);
      if (reason) {
        throw action === 'confirm' && appt.status === 'cancelled'
          ? new ConflictError('APPOINTMENT_CANCELLED', reason)
          : new BusinessRuleError('ACTION_NOT_ALLOWED', reason);
      }

      if (action === 'confirm') {
        const failure = checkTransition('confirm', { ...appt, now });
        if (failure) throw new BusinessRuleError(failure.code, failure.message);
        const updated = await appointments.applyStatus(appt.id, 'confirmed', now, db);
        // Auteur NULL : action faite via le lien de l'email (pas de session).
        await appointments.insertStatusChange({ appointmentId: appt.id, from: appt.status, to: 'confirmed', actorUserId: null }, db);
        await appointments.insertOutboxEvent(
          { aggregateType: 'appointment', aggregateId: appt.id, eventType: 'appointment.status_changed', payload: { ...toAppointmentDto(updated), previousStatus: appt.status, actor: 'patient' } },
          db,
        );
        return { status: updated.status, alreadyDone: false };
      }

      const updated = await appointments.markCancelled(appt.id, CANCEL_REASON, db);
      await appointments.insertStatusChange({ appointmentId: appt.id, from: appt.status, to: 'cancelled', actorUserId: null }, db);
      await appointments.insertOutboxEvent(
        { aggregateType: 'appointment', aggregateId: appt.id, eventType: 'appointment.cancelled', payload: { ...toAppointmentDto(updated), previousStatus: appt.status, actor: 'patient' } },
        db,
      );
      await reminders.cancelPending(appt.id, db);
      return { status: updated.status, alreadyDone: false };
    });

    logger.info({ event: 'appointment.email_action', action, appointmentId, alreadyDone: result.alreadyDone }, 'appointment action from email');
    return { action, ...result };
  }

  async listForAppointment(appointmentId: string): Promise<ReminderDto[]> {
    if (!(await this.deps.reminders.loadContext(appointmentId))) throw new NotFoundError('Rendez-vous');
    const rows = await this.deps.reminders.listForAppointment(appointmentId);
    return rows.map((r) => ({ ...r, dueAt: r.dueAt.toISOString(), sentAt: r.sentAt?.toISOString() ?? null }));
  }

  private verify(token: string) {
    const result = this.deps.tokens.verify(token);
    if (result.ok) return result;
    if (result.reason === 'expired') {
      throw new GoneError('LINK_EXPIRED', 'Ce lien a expiré : le rendez-vous a déjà commencé. Contactez le cabinet si besoin.');
    }
    throw new BadRequestError('INVALID_LINK', 'Ce lien n’est pas valide. Utilisez le lien reçu par email ou connectez-vous à l’application.');
  }

  private isAlreadyDone(action: 'confirm' | 'cancel', status: string): boolean {
    return (action === 'confirm' && status === 'confirmed') || (action === 'cancel' && status === 'cancelled');
  }

  /** Message clair si l'action n'est plus possible, null sinon. */
  private blockingReason(action: 'confirm' | 'cancel', status: string, startsAt: Date): string | null {
    if (this.isAlreadyDone(action, status)) {
      return action === 'confirm' ? 'Votre présence est déjà confirmée.' : 'Ce rendez-vous est déjà annulé.';
    }
    if (status === 'cancelled') return 'Ce rendez-vous a été annulé.';
    if (!CANCELLABLE_BY_PATIENT.has(status)) return 'Ce rendez-vous n’est plus modifiable en ligne. Contactez le cabinet.';
    if (startsAt <= this.deps.clock.now()) return 'Ce rendez-vous est passé.';
    return null;
  }
}
