/**
 * Parcours de visite : confirmation, arrivée, début et fin de consultation, absence.
 * Chaque transition : verrou de ligne + contrôle de version + machine à états +
 * historique + événement outbox, dans UNE transaction.
 */
import type { ActivityAction, AppointmentDto, CreateWalkInRequest } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { AppointmentTypesRepository } from '../appointment-types/appointment-types.repository';
import type { BookingRepository, LockedAppointment } from '../booking/booking.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { PatientAccess } from '../family/patient-access';
import type { VisitNotifier } from '../reminders/visit-push';
import { toAppointmentDto } from '../booking/booking.service';
import { checkTransition, TRANSITIONS, type VisitAction } from './visit-state-machine';

/** Motif posé sur une arrivée d'un jour précédent jamais clôturée, quand le patient revient. */
export const STALE_WAITING_REASON = 'Reparti sans être vu (arrivée d’un jour précédent non clôturée)';

/** Transition → action du journal d'activité du cabinet. */
const ACTIVITY: Record<VisitAction, ActivityAction> = {
  confirm: 'appointment.confirmed',
  check_in: 'appointment.checked_in',
  start: 'appointment.started',
  complete: 'appointment.completed',
  no_show: 'appointment.no_show',
};

interface Deps {
  tx: TransactionManager;
  appointments: BookingRepository;
  doctors: DoctorsRepository;
  types: AppointmentTypesRepository;
  access: PatientAccess;
  activity: ActivityRepository;
  clock: Clock;
  logger: AppLogger;
  /** « Le médecin vous appelle », puis le remerciement de fin de visite, sur le téléphone du patient (optionnel). */
  notifier?: Pick<VisitNotifier, 'notify'>;
}

export class VisitsService {
  constructor(private readonly deps: Deps) {}

  async transition(appointmentId: string, action: VisitAction, principal: AuthPrincipal, expectedVersion?: number): Promise<AppointmentDto> {
    const { tx, appointments, clock, logger } = this.deps;
    const now = clock.now();

    const { before, after } = await tx.run(async (db) => {
      const appt = await appointments.lockForTransition(appointmentId, now, db);
      // Hors périmètre (patient : soi et ses proches ; médecin : son agenda) → 404, sans révéler l'existence.
      if (!appt || !(await this.deps.access.canActOnAppointment(principal, appt))) throw new NotFoundError('Rendez-vous');

      this.assertVersion(appt, expectedVersion);
      const failure = checkTransition(action, { ...appt, now });
      if (failure) {
        throw failure.code === 'INVALID_TRANSITION'
          ? new ConflictError(failure.code, failure.message)
          : new BusinessRuleError(failure.code, failure.message);
      }

      if (action === 'check_in') await this.closeStaleWaiting(appt.patientId, principal, now, db);
      const to = TRANSITIONS[action].to;
      const updated = await appointments.applyStatus(appt.id, to, now, db);
      await appointments.insertStatusChange({ appointmentId: appt.id, from: appt.status, to, actorUserId: principal.sub }, db);
      await this.deps.activity.record(principal, ACTIVITY[action], { patientId: appt.patientId, subjectId: appt.id }, db);
      await appointments.insertOutboxEvent(
        {
          aggregateType: 'appointment',
          aggregateId: appt.id,
          eventType: 'appointment.status_changed',
          payload: { ...toAppointmentDto(updated), previousStatus: appt.status, actor: principal.role === 'patient' ? 'patient' : 'cabinet' },
        },
        db,
      );
      return { before: appt, after: updated };
    });

    logger.info(
      { event: 'appointment.status_changed', appointmentId, from: before.status, to: after.status, actorId: principal.sub, role: principal.role },
      'appointment status changed',
    );
    // Après l'enregistrement, sans l'attendre : le médecin n'est jamais ralenti par l'envoi.
    if (action === 'start') void this.deps.notifier?.notify(after.id, 'called');
    if (action === 'complete') void this.deps.notifier?.notify(after.id, 'completed');
    // Absent : un mot bienveillant (« nous espérons que tout va bien »), jamais un reproche.
    if (after.status === 'no_show') void this.deps.notifier?.notify(after.id, 'missed');
    return toAppointmentDto(after);
  }

  /**
   * Patient sans rendez-vous : la visite entre directement en salle d'attente (ordre d'arrivée).
   * Elle n'occupe pas l'agenda, c'est la file qui la gère.
   */
  async registerWalkIn(input: CreateWalkInRequest, principal: AuthPrincipal): Promise<AppointmentDto> {
    const { tx, appointments, clock, logger, doctors, types } = this.deps;
    if (principal.role === 'doctor' && principal.did !== input.doctorId) {
      throw new ForbiddenError('Un médecin n’enregistre des patients que dans sa propre file');
    }
    const now = clock.now();

    const created = await tx.run(async (db) => {
      if (!(await doctors.findById(input.doctorId, db))) throw new NotFoundError('Médecin');
      const type = await types.findById(input.appointmentTypeId, db);
      if (!type || !type.isActive) throw new NotFoundError('Motif');
      if (type.doctorId !== null && type.doctorId !== input.doctorId) {
        throw new BusinessRuleError('TYPE_NOT_OFFERED', 'Ce soin n’est pas proposé par ce médecin. Choisissez un soin de sa liste.');
      }
      if (!(await appointments.lockPatient(input.patientId, db))) throw new NotFoundError('Patient');
      await this.closeStaleWaiting(input.patientId, principal, now, db);

      const visit = await appointments.insertWalkIn(
        {
          doctorId: input.doctorId,
          patientId: input.patientId,
          appointmentTypeId: type.id,
          arrivedAt: now,
          durationMinutes: type.durationMinutes,
          note: input.note,
        },
        db,
      );
      await appointments.insertStatusChange({ appointmentId: visit.id, from: null, to: 'checked_in', actorUserId: principal.sub }, db);
      await this.deps.activity.record(principal, 'appointment.walk_in', { patientId: input.patientId, subjectId: visit.id }, db);
      await appointments.insertOutboxEvent(
        { aggregateType: 'appointment', aggregateId: visit.id, eventType: 'appointment.booked', payload: { ...toAppointmentDto(visit), actor: 'cabinet' } },
        db,
      );
      return visit;
    });

    logger.info({ event: 'visit.walk_in', appointmentId: created.id, doctorId: input.doctorId, actorId: principal.sub }, 'walk-in registered');
    return toAppointmentDto(created);
  }

  /**
   * Une arrivée d'un jour précédent jamais clôturée (patient reparti sans qu'on le note) est
   * close comme « reparti » au moment où le patient revient : sinon il ne pourrait plus jamais
   * entrer en salle d'attente. Tracé dans l'historique et le journal, au nom de qui enregistre l'arrivée.
   */
  private async closeStaleWaiting(patientId: string, principal: AuthPrincipal, now: Date, db: Db): Promise<void> {
    const { appointments } = this.deps;
    for (const stale of await appointments.lockStaleWaiting(patientId, now, db)) {
      const closed = await appointments.markCancelled(stale.id, STALE_WAITING_REASON, db);
      await appointments.insertStatusChange({ appointmentId: stale.id, from: 'checked_in', to: 'cancelled', actorUserId: principal.sub }, db);
      await this.deps.activity.record(principal, 'appointment.cancelled', { patientId, subjectId: stale.id }, db);
      await appointments.insertOutboxEvent(
        {
          aggregateType: 'appointment',
          aggregateId: stale.id,
          eventType: 'appointment.cancelled',
          payload: { ...toAppointmentDto(closed), previousStatus: 'checked_in', actor: 'cabinet' },
        },
        db,
      );
      this.deps.logger.info({ event: 'visit.stale_waiting_closed', appointmentId: stale.id, actorId: principal.sub }, 'stale waiting visit closed');
    }
  }

  private assertVersion(appt: LockedAppointment, expectedVersion?: number): void {
    if (expectedVersion !== undefined && appt.version !== expectedVersion) {
      throw new ConflictError(
        'STALE_VERSION',
        'Ce rendez-vous a été modifié entre-temps. Rechargez la page pour voir son état actuel.',
      );
    }
  }
}
