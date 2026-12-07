/**
 * BookingService, réservation sûre en cas d'accès concurrents.
 *
 * ┌──────────────────────────── Stratégie à 3 niveaux ────────────────────────────┐
 * │ 1. Redis (UX)        Pré-réservation TTL posée à la SÉLECTION du créneau.     │
 * │                      Advisory : si Redis tombe, on continue sans.             │
 * │ 2. SELECT FOR UPDATE Sérialise les transactions qui visent le MÊME créneau.   │
 * │ 3. Contraintes SQL   EXCLUDE + UNIQUE partiel : même un bug applicatif ne     │
 * │                      peut pas produire de double réservation.                 │
 * └───────────────────────────────────────────────────────────────────────────────┘
 * En cas de collision : 409 + créneaux alternatifs les plus proches, calculés HORS
 * transaction pour ne jamais prolonger la détention du verrou.
 *
 * Ce service ne contient AUCUN SQL : il orchestre les repositories dans une transaction.
 */
import type {
  AgendaEntryDto,
  AppointmentDto,
  BookAppointmentRequest,
  AppointmentEventData,
  ListAgendaQuery,
  ListMyAppointmentsQuery,
  ListPatientAppointmentsQuery,
  Page,
  SlotDto,
  SlotHoldResponse,
} from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, DomainError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityActor, ActivityRepository } from '../activity/activity.repository';
import type { AppointmentTypesRepository } from '../appointment-types/appointment-types.repository';
import type { PatientAccess } from '../family/patient-access';
import type { VisitNotifier } from '../reminders/visit-push';
import type { RemindersRepository } from '../reminders/reminders.repository';
import type { SlotsRepository } from '../slots/slots.repository';
import { toSlotDto } from '../slots/slots.service';
import { DuplicateIdempotencyKeyError, PatientTimeConflictError, SlotUnavailableError } from './booking.errors';
import type { SlotHoldStore, WaitlistHooks } from './booking.ports';
import type { AppointmentRecord, BookingRepository, BookingSourceValue } from './booking.repository';

export interface BookingConfig {
  lockTimeoutMs: number;
  minLeadMinutes: number;
  holdTtlSeconds: number;
  alternativesCount: number;
  /** RDV à venir maximum par patient pour les réservations en ligne. */
  maxActivePerPatient: number;
}

export interface BookCommand {
  patientId: string;
  slotId: string;
  appointmentTypeId: string;
  idempotencyKey: string;
  source: BookingSourceValue;
  holdToken?: string;
  note?: string;
  /** Utilisateur à l'origine de l'action (historique, propriétaire de la pré-réservation). Absent = action système. */
  actorUserId?: string;
  /** Auteur (journal d'activité du cabinet). */
  actor?: ActivityActor;
  /** RDV de contrôle : visite d'origine. */
  followUpOfId?: string;
}

export interface BookingResult {
  appointment: AppointmentDto;
  /** true si la requête rejoue une réservation déjà réussie (retry réseau, double tap). */
  replayed: boolean;
}

interface Deps {
  tx: TransactionManager;
  appointments: BookingRepository;
  slots: SlotsRepository;
  types: AppointmentTypesRepository;
  holds: SlotHoldStore;
  access: PatientAccess;
  waitlist: WaitlistHooks;
  reminders: RemindersRepository;
  activity: ActivityRepository;
  clock: Clock;
  logger: AppLogger;
  config: BookingConfig;
  /** Mot au patient après l'annulation (bonne santé ; excuses si c'est le cabinet). */
  notifier?: Pick<VisitNotifier, 'notify'>;
  /** Jours de fermeture (fériés, congés) : rien ne s'y réserve, aucune place libérée n'y est proposée. */
  closures?: { isClosed(doctorId: string, at: Date, db?: Db): Promise<boolean> };
}

export const toAppointmentDto = (a: AppointmentRecord): AppointmentDto => ({
  id: a.id,
  doctorId: a.doctorId,
  patientId: a.patientId,
  appointmentTypeId: a.appointmentTypeId,
  slotId: a.slotId,
  isWalkIn: a.isWalkIn,
  startsAt: a.startsAt.toISOString(),
  endsAt: a.endsAt.toISOString(),
  status: a.status,
  source: a.source,
  version: a.version,
  checkedInAt: a.checkedInAt?.toISOString() ?? null,
  consultationStartedAt: a.consultationStartedAt?.toISOString() ?? null,
  completedAt: a.completedAt?.toISOString() ?? null,
  followUpOfId: a.followUpOfId,
});

/**
 * Statuts annulables. Le personnel peut aussi annuler une visite en salle d'attente
 * (patient reparti sans consulter) : sinon elle resterait bloquée indéfiniment.
 */
export const CANCELLABLE_BY_PATIENT = new Set(['scheduled', 'confirmed']);
const CANCELLABLE_BY_STAFF = new Set(['scheduled', 'confirmed', 'checked_in']);

export class BookingService {
  constructor(private readonly deps: Deps) {}

  /**
   * Traduit la requête HTTP + l'identité en commande métier (qui réserve pour qui).
   * Un patient réserve pour lui-même ou pour un proche rattaché à son compte famille.
   */
  async prepare(principal: AuthPrincipal, body: BookAppointmentRequest): Promise<BookCommand> {
    const base = {
      slotId: body.slotId,
      appointmentTypeId: body.appointmentTypeId,
      idempotencyKey: body.idempotencyKey,
      holdToken: body.holdToken,
      note: body.note,
      actorUserId: principal.sub,
      actor: { sub: principal.sub, role: principal.role, rep: principal.rep },
    };
    if (principal.role === 'patient') {
      if (!principal.pid) throw new ForbiddenError('Aucun dossier patient lié à ce compte');
      if (body.followUpOfId) throw new ForbiddenError('Seul le cabinet peut fixer un rendez-vous de contrôle');
      const patientId = body.patientId ?? principal.pid;
      if (!(await this.deps.access.canAccessPatient(principal, patientId))) {
        throw new ForbiddenError('Vous pouvez réserver pour vous-même ou pour un proche ajouté à votre famille dans l’application.');
      }
      return { ...base, patientId, source: 'mobile' };
    }
    if (!body.patientId) throw new BusinessRuleError('PATIENT_REQUIRED', 'Indiquez le patient pour lequel vous réservez.');
    return { ...base, patientId: body.patientId, source: 'desk', followUpOfId: body.followUpOfId };
  }

  async book(cmd: BookCommand): Promise<BookingResult> {
    const { tx, appointments, config } = this.deps;

    // 0. Idempotence : le client a peut-être déjà réussi puis perdu la réponse.
    const previous = await appointments.findByIdempotencyKey(cmd.patientId, cmd.idempotencyKey);
    if (previous) return { appointment: toAppointmentDto(previous), replayed: true };

    // 1. Pré-contrôle Redis (rapide, sans toucher la base).
    await this.assertNotHeldByAnotherPatient(cmd);

    // 2. Transaction critique, la plus courte possible.
    try {
      const created = await tx.run(
        async (db) => {
          const { slot, type } = await this.checkSlot(cmd, db);

          const patient = await appointments.lockPatient(cmd.patientId, db);
          if (!patient) throw new NotFoundError('Patient');
          // Anti-accaparement : limite de RDV à venir par personne en ligne (le secrétariat n'est pas limité).
          if (cmd.source === 'mobile') {
            const upcoming = await appointments.countUpcomingActive(cmd.patientId, this.deps.clock.now(), db);
            if (upcoming >= config.maxActivePerPatient) {
              throw new BusinessRuleError(
                'BOOKING_LIMIT_REACHED',
                `${patient.firstName} a déjà ${upcoming} rendez-vous à venir (maximum ${config.maxActivePerPatient}). Annulez-en un ou contactez le cabinet.`,
              );
            }
          }
          if (cmd.followUpOfId) {
            const origin = await appointments.findFollowUpOrigin(cmd.followUpOfId, db);
            if (!origin || origin.patientId !== cmd.patientId || !['in_consultation', 'completed'].includes(origin.status)) {
              throw new BusinessRuleError('INVALID_FOLLOW_UP', 'Un rendez-vous de contrôle doit faire suite à une consultation de ce même patient.');
            }
          }

          const appointment = await appointments.insert(
            {
              doctorId: slot.doctorId,
              patientId: cmd.patientId,
              appointmentTypeId: type.id,
              slotId: slot.id,
              startsAt: slot.startsAt,
              endsAt: slot.endsAt,
              source: cmd.source,
              idempotencyKey: cmd.idempotencyKey,
              note: cmd.note,
              followUpOfId: cmd.followUpOfId,
              // Réservé par le patient lui-même : déjà confirmé. Saisi par le cabinet : le patient confirme.
              status: cmd.source === 'mobile' ? 'confirmed' : 'scheduled',
            },
            db,
          );
          await appointments.insertStatusChange(
            { appointmentId: appointment.id, from: null, to: appointment.status, actorUserId: cmd.actorUserId ?? null },
            db,
          );
          if (cmd.actor) await this.deps.activity.record(cmd.actor, 'appointment.booked', { patientId: cmd.patientId, subjectId: appointment.id }, db);
          await this.deps.waitlist.onBooked(cmd.patientId, slot.doctorId, slot.id, slot.startsAt, db);
          // Rappels J-1 / H-2 : créés avec le RDV (même transaction), jamais perdus.
          await this.deps.reminders.schedule(appointment.id, appointment.startsAt, this.deps.clock.now(), db);

          // Même transaction ⇒ l'événement existe si et seulement si le RDV existe.
          await appointments.insertOutboxEvent(
            {
              aggregateType: 'appointment',
              aggregateId: appointment.id,
              eventType: 'appointment.booked',
              payload: { ...toAppointmentDto(appointment), actor: cmd.source === 'mobile' ? 'patient' : 'cabinet' },
            },
            db,
          );
          return appointment;
        },
        { lockTimeoutMs: config.lockTimeoutMs },
      );

      await this.releaseHoldQuietly(cmd);
      this.deps.logger.info(
        { event: 'appointment.booked', appointmentId: created.id, slotId: cmd.slotId, source: cmd.source },
        'appointment booked',
      );
      return { appointment: toAppointmentDto(created), replayed: false };
    } catch (err) {
      return this.recover(err, cmd);
    }
  }

  /**
   * Créneau et soin vérifiés sous verrou (le créneau reste verrouillé jusqu'à la fin de la
   * transaction) : ouvert, à venir, hors fermeture, soin proposé, durée suffisante, libre.
   */
  private async checkSlot(cmd: BookCommand, db: Db) {
    const { slots, types } = this.deps;
    const slot = await slots.lockForBooking(cmd.slotId, db); // ⟵ point de sérialisation
    // Retiré à l'instant par le cabinet : même réponse qu'une place prise (alternatives proposées).
    if (!slot) throw new SlotUnavailableError(cmd.slotId, 'REMOVED');
    if (slot.status !== 'open') throw new SlotUnavailableError(slot.id, 'BLOCKED');
    if (cmd.source === 'mobile') {
      if (!slot.onlineBookable) throw new SlotUnavailableError(slot.id, 'NOT_ONLINE_BOOKABLE');
      if (slot.startsAt < this.earliestOnlineStart()) throw new SlotUnavailableError(slot.id, 'TOO_LATE');
    }
    if (slot.startsAt <= this.deps.clock.now()) throw new SlotUnavailableError(slot.id, 'TOO_LATE');
    if (await this.deps.closures?.isClosed(slot.doctorId, slot.startsAt, db)) {
      throw new BusinessRuleError('PRACTICE_CLOSED', 'Le cabinet est fermé ce jour-là (jour férié ou congé). Choisissez un autre jour.');
    }

    const type = await types.findById(cmd.appointmentTypeId, db);
    if (!type || !type.isActive) throw new NotFoundError('Motif');
    if (type.doctorId !== null && type.doctorId !== slot.doctorId) {
      throw new BusinessRuleError('TYPE_NOT_OFFERED', 'Ce soin n’est pas proposé par ce médecin. Choisissez un soin de sa liste.');
    }
    if (cmd.source === 'mobile' && !type.bookableOnline) {
      throw new BusinessRuleError('TYPE_NOT_BOOKABLE_ONLINE', 'Ce motif ne peut pas être réservé en ligne.');
    }
    const slotMinutes = (slot.endsAt.getTime() - slot.startsAt.getTime()) / 60_000;
    if (type.durationMinutes > slotMinutes) {
      throw new BusinessRuleError('TYPE_TOO_LONG', 'La durée de ce motif dépasse celle du créneau.');
    }

    // Verrou acquis : ce contrôle voit l'état réellement commité.
    if (await slots.hasActiveAppointment(slot.id, db)) throw new SlotUnavailableError(slot.id, 'ALREADY_BOOKED');
    // Place proposée à un inscrit de la liste d'attente : à lui seul en ligne (le cabinet garde la main).
    if (cmd.source === 'mobile' && (await this.deps.waitlist.isOfferedToOthers(slot.id, cmd.patientId, db))) {
      throw new SlotUnavailableError(slot.id, 'HELD_BY_OTHER');
    }
    return { slot, type };
  }

  /** Pré-réservation posée quand le patient touche un créneau dans l'app. */
  async hold(slotId: string, appointmentTypeId: string, ownerUserId: string): Promise<SlotHoldResponse> {
    const slot = await this.deps.slots.findById(slotId);
    if (!slot) throw new NotFoundError('Créneau');
    // La pré-réservation appartient au COMPTE (ex. un parent qui choisit un créneau pour son enfant).
    const hold = await this.deps.holds.acquire(slotId, ownerUserId, this.deps.config.holdTtlSeconds * 1000);
    if (!hold) {
      const alternatives = await this.findAlternatives({ slotId, appointmentTypeId, ownerUserId, source: 'mobile' });
      throw new SlotUnavailableError(slotId, 'HELD_BY_OTHER', alternatives);
    }
    return { slotId, holdToken: hold.token, expiresAt: hold.expiresAt.toISOString() };
  }

  async cancel(appointmentId: string, principal: AuthPrincipal, reason?: string): Promise<AppointmentDto> {
    const { tx, appointments, clock, logger } = this.deps;
    let offer: unknown = null;
    const cancelled = await tx.run(async (db) => {
      const appt = await appointments.lockById(appointmentId, db);
      // Un patient qui vise le RDV d'un autre reçoit 404 (pas 403) : on ne révèle pas son existence.
      if (!appt || !(await this.deps.access.canActOnAppointment(principal, appt))) throw new NotFoundError('Rendez-vous');
      const cancellable = principal.role === 'patient' ? CANCELLABLE_BY_PATIENT : CANCELLABLE_BY_STAFF;
      if (!cancellable.has(appt.status)) {
        throw new BusinessRuleError('NOT_CANCELLABLE', `Un rendez-vous au statut « ${appt.status} » ne peut pas être annulé`);
      }
      if (principal.role === 'patient' && appt.startsAt <= clock.now()) {
        throw new BusinessRuleError('NOT_CANCELLABLE', 'Un rendez-vous passé ne peut pas être annulé');
      }
      const updated = await appointments.markCancelled(appt.id, reason ?? null, db);
      await appointments.insertStatusChange(
        { appointmentId: appt.id, from: appt.status, to: 'cancelled', actorUserId: principal.sub },
        db,
      );
      await this.deps.activity.record(principal, 'appointment.cancelled', { patientId: appt.patientId, subjectId: appt.id }, db);
      await this.deps.reminders.cancelPending(appt.id, db);
      await appointments.insertOutboxEvent(
        {
          aggregateType: 'appointment',
          aggregateId: updated.id,
          eventType: 'appointment.cancelled',
          payload: {
            ...toAppointmentDto(updated),
            previousStatus: appt.status,
            actor: principal.role === 'patient' ? 'patient' : 'cabinet',
          } satisfies AppointmentEventData,
        },
        db,
      );
      // Place libérée : proposée au prochain inscrit de la liste d'attente (après l'événement d'annulation).
      // Sauf un jour de fermeture : la place n'existe plus.
      if (updated.slotId && updated.startsAt > clock.now() && !(await this.deps.closures?.isClosed(updated.doctorId, updated.startsAt, db))) {
        offer = await this.deps.waitlist.onSlotFreed(updated.slotId, db);
      }
      return updated;
    });
    if (offer) await this.deps.waitlist.notify(offer);
    // Sans l'attendre : un rendez-vous déjà passé (nettoyage) n'appelle pas de message.
    if (cancelled.startsAt > clock.now()) {
      void this.deps.notifier?.notify(cancelled.id, principal.role === 'patient' ? 'cancelled_by_patient' : 'cancelled_by_cabinet');
    }
    logger.info({ event: 'appointment.cancelled', appointmentId, actorId: principal.sub, role: principal.role }, 'appointment cancelled');
    return toAppointmentDto(cancelled);
  }

  /**
   * Déplacer un rendez-vous vers un autre créneau du MÊME médecin, en une transaction : l'ancien
   * est annulé (« déplacé ») et le nouveau pris, jamais l'un sans l'autre. Même soin, même note,
   * même suite de consultation. Le patient le fait depuis l'application (créneaux ouverts en
   * ligne), le cabinet depuis l'agenda ou le dossier. Rejouable (clé d'idempotence).
   */
  async reschedule(
    appointmentId: string,
    principal: AuthPrincipal,
    body: { slotId: string; idempotencyKey: string; holdToken?: string },
  ): Promise<BookingResult> {
    const { tx, appointments, clock, config } = this.deps;
    const current = await appointments.findById(appointmentId);
    if (!current || !(await this.deps.access.canActOnAppointment(principal, current))) throw new NotFoundError('Rendez-vous');
    const isPatient = principal.role === 'patient';
    const cmd: BookCommand = {
      patientId: current.patientId,
      slotId: body.slotId,
      appointmentTypeId: current.appointmentTypeId,
      idempotencyKey: body.idempotencyKey,
      holdToken: body.holdToken,
      source: isPatient ? 'mobile' : 'desk',
      actorUserId: principal.sub,
      actor: { sub: principal.sub, role: principal.role, rep: principal.rep },
    };
    const previous = await appointments.findByIdempotencyKey(cmd.patientId, cmd.idempotencyKey);
    if (previous) return { appointment: toAppointmentDto(previous), replayed: true };
    await this.assertNotHeldByAnotherPatient(cmd);

    try {
      const moved = await tx.run(
        async (db) => {
          const old = await appointments.lockById(appointmentId, db);
          if (!old) throw new NotFoundError('Rendez-vous');
          if (!CANCELLABLE_BY_PATIENT.has(old.status)) {
            throw new BusinessRuleError('NOT_RESCHEDULABLE', 'Seul un rendez-vous à venir, où le patient n’est pas encore arrivé, peut être déplacé.');
          }
          if (old.startsAt <= clock.now()) throw new BusinessRuleError('NOT_RESCHEDULABLE', 'Un rendez-vous passé ne peut pas être déplacé.');
          if (old.slotId === cmd.slotId) throw new BusinessRuleError('SAME_SLOT', 'Choisissez un autre créneau que celui du rendez-vous actuel.');

          const { slot, type } = await this.checkSlot(cmd, db);
          if (slot.doctorId !== old.doctorId) {
            throw new BusinessRuleError('OTHER_DOCTOR', 'Un rendez-vous se déplace chez le même médecin. Pour un autre médecin, annulez puis réservez.');
          }

          // 1. L'ancien est libéré d'abord (le patient ne peut pas avoir deux rendez-vous qui se chevauchent).
          const cancelled = await appointments.markCancelled(old.id, 'Rendez-vous déplacé', db);
          await appointments.insertStatusChange({ appointmentId: old.id, from: old.status, to: 'cancelled', actorUserId: principal.sub }, db);
          await this.deps.reminders.cancelPending(old.id, db);

          // 2. Le nouveau, avec le même soin et la même note.
          const created = await appointments.insert(
            {
              doctorId: slot.doctorId,
              patientId: old.patientId,
              appointmentTypeId: type.id,
              slotId: slot.id,
              startsAt: slot.startsAt,
              endsAt: slot.endsAt,
              source: cmd.source,
              idempotencyKey: cmd.idempotencyKey,
              note: (await appointments.noteOf(old.id, db)) ?? undefined,
              followUpOfId: old.followUpOfId ?? undefined,
              rescheduledFromId: old.id,
              // Choisi par le patient : confirmé. Déplacé par le cabinet : le patient reconfirme la nouvelle heure.
              status: isPatient ? 'confirmed' : 'scheduled',
            },
            db,
          );
          await appointments.insertStatusChange({ appointmentId: created.id, from: null, to: created.status, actorUserId: principal.sub }, db);
          await this.deps.activity.record(principal, 'appointment.rescheduled', { patientId: old.patientId, subjectId: created.id }, db);
          await this.deps.reminders.schedule(created.id, created.startsAt, clock.now(), db);
          await this.deps.waitlist.onBooked(old.patientId, slot.doctorId, slot.id, slot.startsAt, db);

          const actor = isPatient ? 'patient' : 'cabinet';
          await appointments.insertOutboxEvent(
            {
              aggregateType: 'appointment',
              aggregateId: old.id,
              eventType: 'appointment.cancelled',
              payload: { ...toAppointmentDto(cancelled), previousStatus: old.status, actor, rescheduledToId: created.id },
            },
            db,
          );
          await appointments.insertOutboxEvent(
            {
              aggregateType: 'appointment',
              aggregateId: created.id,
              eventType: 'appointment.booked',
              payload: { ...toAppointmentDto(created), actor, rescheduledFromId: old.id },
            },
            db,
          );
          // Place libérée : proposée au prochain inscrit de la liste d'attente.
          const offer =
            cancelled.slotId && !(await this.deps.closures?.isClosed(cancelled.doctorId, cancelled.startsAt, db))
              ? await this.deps.waitlist.onSlotFreed(cancelled.slotId, db)
              : null;
          return { created, offer };
        },
        { lockTimeoutMs: config.lockTimeoutMs },
      );

      if (moved.offer) await this.deps.waitlist.notify(moved.offer);
      await this.releaseHoldQuietly(cmd);
      if (!isPatient) void this.deps.notifier?.notify(moved.created.id, 'rescheduled_by_cabinet');
      this.deps.logger.info(
        { event: 'appointment.rescheduled', fromId: appointmentId, appointmentId: moved.created.id, actorId: principal.sub, role: principal.role },
        'appointment rescheduled',
      );
      return { appointment: toAppointmentDto(moved.created), replayed: false };
    } catch (err) {
      return this.recover(err, cmd);
    }
  }

  /** RDV du titulaire ET de ses proches (ou d'un seul membre avec ?patientId=). */
  async listMine(principal: AuthPrincipal, query: ListMyAppointmentsQuery): Promise<Page<AppointmentDto>> {
    const managed = await this.deps.access.managedPatientIds(principal);
    if (query.patientId && !managed.includes(query.patientId)) throw new NotFoundError('Membre de la famille');
    const rows = await this.deps.appointments.listForPatients({
      patientIds: query.patientId ? [query.patientId] : managed,
      scope: query.scope,
      now: this.deps.clock.now(),
      limit: query.limit,
      after: decodeCursor(query.cursor, TimeIdCursor),
    });
    return toPage(rows, query.limit, toAppointmentDto, (r) => [r.startsAt.toISOString(), r.id]);
  }

  /** Historique d'un dossier pour le cabinet (le médecin y retrouve toutes les visites du patient). */
  async listForPatientRecord(patientId: string, query: ListPatientAppointmentsQuery): Promise<Page<AppointmentDto>> {
    if ((await this.deps.appointments.findPatientFirstName(patientId)) === null) throw new NotFoundError('Patient');
    const rows = await this.deps.appointments.listForPatients({
      patientIds: [patientId],
      scope: query.scope,
      now: this.deps.clock.now(),
      limit: query.limit,
      after: decodeCursor(query.cursor, TimeIdCursor),
    });
    return toPage(rows, query.limit, toAppointmentDto, (r) => [r.startsAt.toISOString(), r.id]);
  }

  async listAgenda(query: ListAgendaQuery): Promise<Page<AgendaEntryDto>> {
    const rows = await this.deps.appointments.listForDoctor({
      doctorId: query.doctorId,
      from: new Date(query.from),
      to: new Date(query.to),
      limit: query.limit,
      after: decodeCursor(query.cursor, TimeIdCursor),
    });
    return toPage(
      rows,
      query.limit,
      (r) => ({ ...toAppointmentDto(r), patientFirstName: r.patientFirstName, patientLastName: r.patientLastName, patientPhone: r.patientPhone, note: r.note }),
      (r) => [r.startsAt.toISOString(), r.id],
    );
  }

  /**
   * Traduit un échec en résultat métier :
   * - rejeu concurrent de la même requête → on renvoie le RDV existant ;
   * - toute SlotUnavailableError est enrichie avec les alternatives.
   */
  private async recover(err: unknown, cmd: BookCommand): Promise<BookingResult> {
    const isConflict =
      err instanceof SlotUnavailableError || err instanceof PatientTimeConflictError || err instanceof DuplicateIdempotencyKeyError;
    if (!isConflict) throw err;

    // Double tap avec la même clé : la 1re requête a gagné, la 2e a buté sur le verrou
    // ou la contrainte. Ce n'est pas un conflit, c'est un rejeu.
    const replay = await this.deps.appointments.findByIdempotencyKey(cmd.patientId, cmd.idempotencyKey);
    if (replay) return { appointment: toAppointmentDto(replay), replayed: true };

    if (err instanceof SlotUnavailableError) {
      this.deps.logger.info({ event: 'appointment.conflict', slotId: cmd.slotId, reason: err.reason }, 'booking conflict');
      throw err.withAlternatives(await this.findAlternatives(this.alternativesQuery(cmd)));
    }
    if (err instanceof PatientTimeConflictError) {
      throw new PatientTimeConflictError((await this.deps.appointments.findPatientFirstName(cmd.patientId)) ?? undefined);
    }
    throw err;
  }

  private async assertNotHeldByAnotherPatient(cmd: BookCommand): Promise<void> {
    // Le secrétariat passe outre les pré-réservations mobiles (patient au guichet).
    if (cmd.source !== 'mobile') return;
    try {
      const holder = await this.deps.holds.getHolder(cmd.slotId);
      if (holder && holder.ownerId !== cmd.actorUserId) {
        throw new SlotUnavailableError(cmd.slotId, 'HELD_BY_OTHER').withAlternatives(await this.findAlternatives(this.alternativesQuery(cmd)));
      }
    } catch (err) {
      if (err instanceof DomainError) throw err;
      // Redis indisponible : dégradation sans risque, PostgreSQL reste l'arbitre.
      this.deps.logger.warn({ err, slotId: cmd.slotId }, 'slot hold check skipped (redis unavailable)');
    }
  }

  private async releaseHoldQuietly(cmd: BookCommand): Promise<void> {
    if (!cmd.holdToken) return;
    try {
      if (cmd.actorUserId) await this.deps.holds.release(cmd.slotId, cmd.actorUserId, cmd.holdToken);
    } catch (err) {
      this.deps.logger.warn({ err, slotId: cmd.slotId }, 'slot hold release failed (TTL will clean up)');
    }
  }

  /** Créneaux libres les plus proches de celui demandé, chez le même médecin. */
  private alternativesQuery(cmd: BookCommand) {
    return { slotId: cmd.slotId, appointmentTypeId: cmd.appointmentTypeId, ownerUserId: cmd.actorUserId ?? '', source: cmd.source };
  }

  async findAlternatives(cmd: { slotId: string; appointmentTypeId: string; ownerUserId: string; source: BookingSourceValue }): Promise<SlotDto[]> {
    const { slots, types, holds, config, logger, clock } = this.deps;
    try {
      const [target, type] = await Promise.all([slots.findById(cmd.slotId), types.findById(cmd.appointmentTypeId)]);
      if (!target) return [];

      const onlineOnly = cmd.source === 'mobile';
      const candidates = await slots.findNearestAvailable({
        doctorId: target.doctorId,
        around: target.startsAt,
        notBefore: onlineOnly ? this.earliestOnlineStart() : clock.now(),
        minDurationMinutes: type?.durationMinutes ?? 0,
        onlineOnly,
        excludeSlotIds: [target.id],
        limit: config.alternativesCount * 3, // sur-échantillonnage, puis filtre des créneaux pré-réservés
      });
      const heldIds = await holds.heldByOthers(candidates.map((s) => s.id), cmd.ownerUserId).catch(() => new Set<string>());

      return candidates.filter((s) => !heldIds.has(s.id)).slice(0, config.alternativesCount).map(toSlotDto);
    } catch (err) {
      // Ne jamais masquer le vrai résultat (409) par une erreur annexe.
      logger.error({ err, slotId: cmd.slotId }, 'failed to compute alternatives');
      return [];
    }
  }

  private earliestOnlineStart(): Date {
    return new Date(this.deps.clock.now().getTime() + this.deps.config.minLeadMinutes * 60_000);
  }
}
