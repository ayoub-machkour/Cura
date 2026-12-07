/**
 * Accès aux rendez-vous et à l'outbox. SQL uniquement.
 * Les violations de contraintes sont traduites en erreurs métier ICI : le service
 * ne connaît pas les codes SQLSTATE ni les noms de contraintes.
 */
import type { Pool } from 'pg';
import type { AppointmentEventData, AppointmentStatus } from '@cura/shared';
import { deriveNotification } from '@cura/shared';
import type { NotificationsRepository } from '../notifications/notifications.repository';
import { type Db, isPgError, PgErrorCode } from '../../infra/db/transaction';
import { ConflictError, UnauthorizedError } from '../../common/errors';
import { DuplicateIdempotencyKeyError, PatientTimeConflictError, SlotUnavailableError } from './booking.errors';

export type BookingSourceValue = 'mobile' | 'desk' | 'phone';

export interface AppointmentRecord {
  id: string;
  doctorId: string;
  patientId: string;
  appointmentTypeId: string;
  slotId: string | null;
  /** Visite sans rendez-vous (jamais de créneau). Un RDV annulé/manqué peut aussi avoir perdu le sien. */
  isWalkIn: boolean;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  source: BookingSourceValue;
  version: number;
  checkedInAt: Date | null;
  consultationStartedAt: Date | null;
  completedAt: Date | null;
  followUpOfId: string | null;
}

/** RDV verrouillé pour une transition, avec les jours calendaires calculés dans le fuseau du médecin. */
export interface LockedAppointment extends AppointmentRecord {
  /** Jour local du RDV (YYYY-MM-DD). */
  appointmentDay: string;
  /** Jour local de `now` (YYYY-MM-DD). */
  today: string;
}

export interface NewAppointment {
  doctorId: string;
  patientId: string;
  appointmentTypeId: string;
  slotId: string;
  startsAt: Date;
  endsAt: Date;
  source: BookingSourceValue;
  idempotencyKey: string;
  note?: string;
  followUpOfId?: string;
  /** Déplacement : rendez-vous remplacé. */
  rescheduledFromId?: string;
  /** « confirmed » quand le patient a choisi lui-même son créneau : rien à reconfirmer. */
  status: 'scheduled' | 'confirmed';
}

export interface AgendaRecord extends AppointmentRecord {
  patientFirstName: string;
  patientLastName: string;
  patientPhone: string;
  note: string | null;
}

export interface OutboxEvent {
  aggregateType: 'appointment';
  aggregateId: string;
  eventType: 'appointment.booked' | 'appointment.cancelled' | 'appointment.status_changed';
  /** `actor` obligatoire : il décide qui est prévenu. */
  payload: AppointmentEventData & { actor: 'patient' | 'cabinet' };
}

const columns = (alias = '') => {
  const a = alias ? `${alias}.` : '';
  return `
  ${a}id, ${a}doctor_id AS "doctorId", ${a}patient_id AS "patientId", ${a}appointment_type_id AS "appointmentTypeId",
  ${a}slot_id AS "slotId", ${a}is_walk_in AS "isWalkIn", ${a}starts_at AS "startsAt", ${a}ends_at AS "endsAt", ${a}status, ${a}source, ${a}version,
  ${a}checked_in_at AS "checkedInAt", ${a}consultation_started_at AS "consultationStartedAt", ${a}completed_at AS "completedAt",
  ${a}follow_up_of AS "followUpOfId"`;
};
const COLUMNS = columns();

/** Horodatage posé par chaque statut cible (liste blanche : aucun nom de colonne dynamique non maîtrisé). */
const TIMESTAMP_FOR_STATUS: Partial<Record<AppointmentStatus, string>> = {
  confirmed: 'confirmed_at',
  checked_in: 'checked_in_at',
  in_consultation: 'consultation_started_at',
  completed: 'completed_at',
  no_show: 'no_show_at',
};

/** Un patient déjà présent dans une file d'attente ne peut pas y entrer une seconde fois. */
function translateQueueConflict(err: unknown): unknown {
  if (isPgError(err) && err.constraint === 'uq_appointments_patient_in_queue') {
    return new ConflictError('PATIENT_ALREADY_IN_QUEUE', 'Ce patient est déjà en salle d’attente ou en consultation');
  }
  return err;
}

export class BookingRepository {
  constructor(
    private readonly pool: Pool,
    private readonly notifications: NotificationsRepository,
  ) {}

  async insert(input: NewAppointment, tx: Db): Promise<AppointmentRecord> {
    try {
      const { rows } = await tx.query<AppointmentRecord>(
        `INSERT INTO appointments
           (doctor_id, patient_id, appointment_type_id, slot_id, starts_at, ends_at, source, idempotency_key, note, follow_up_of,
            status, confirmed_at, rescheduled_from)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::appointment_status,
                 CASE WHEN $11::appointment_status = 'confirmed' THEN now() END, $12)
         RETURNING ${COLUMNS}`,
        [
          input.doctorId,
          input.patientId,
          input.appointmentTypeId,
          input.slotId,
          input.startsAt,
          input.endsAt,
          input.source,
          input.idempotencyKey,
          input.note ?? null,
          input.followUpOfId ?? null,
          input.status,
          input.rescheduledFromId ?? null,
        ],
      );
      return rows[0]!;
    } catch (err) {
      if (!isPgError(err)) throw err;
      switch (err.constraint) {
        case 'uq_appointments_idempotency':
          throw new DuplicateIdempotencyKeyError();
        case 'ex_appointments_patient_overlap':
          throw new PatientTimeConflictError();
        case 'uq_appointments_active_slot':
        case 'ex_appointments_doctor_overlap':
          throw new SlotUnavailableError(input.slotId, 'ALREADY_BOOKED');
      }
      if (err.code === PgErrorCode.LockNotAvailable) throw new SlotUnavailableError(input.slotId, 'LOCK_CONTENTION');
      throw err;
    }
  }

  /**
   * Verrouille le dossier patient : sérialise les réservations simultanées d'un MÊME patient
   * (sinon 5 requêtes parallèles compteraient toutes « 0 RDV » et dépasseraient la limite).
   * Ordre des verrous toujours créneau → patient : aucun interblocage possible.
   */
  async lockPatient(patientId: string, tx: Db): Promise<{ firstName: string } | null> {
    const { rows } = await tx.query<{ firstName: string }>(
      `SELECT first_name AS "firstName" FROM patients WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [patientId],
    );
    return rows[0] ?? null;
  }

  async findPatientFirstName(patientId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ firstName: string }>(`SELECT first_name AS "firstName" FROM patients WHERE id = $1 AND deleted_at IS NULL`, [patientId]);
    return rows[0]?.firstName ?? null;
  }

  /** Visite d'origine d'un RDV de contrôle. */
  async findFollowUpOrigin(id: string, tx: Db): Promise<{ patientId: string; status: AppointmentStatus } | null> {
    const { rows } = await tx.query<{ patientId: string; status: AppointmentStatus }>(
      `SELECT patient_id AS "patientId", status FROM appointments WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** RDV à venir encore actifs (réservés ou confirmés) d'un patient. */
  async countUpcomingActive(patientId: string, now: Date, tx: Db): Promise<number> {
    const { rows } = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM appointments
        WHERE patient_id = $1 AND starts_at > $2 AND status IN ('scheduled', 'confirmed')`,
      [patientId, now],
    );
    return rows[0]?.n ?? 0;
  }

  async findByIdempotencyKey(patientId: string, key: string): Promise<AppointmentRecord | null> {
    const { rows } = await this.pool.query<AppointmentRecord>(
      `SELECT ${COLUMNS} FROM appointments WHERE patient_id = $1 AND idempotency_key = $2`,
      [patientId, key],
    );
    return rows[0] ?? null;
  }

  /** Note du cabinet d'un rendez-vous (reprise sur le rendez-vous déplacé). */
  async noteOf(id: string, tx: Db): Promise<string | null> {
    const { rows } = await tx.query<{ note: string | null }>(`SELECT note FROM appointments WHERE id = $1`, [id]);
    return rows[0]?.note ?? null;
  }

  async findById(id: string): Promise<AppointmentRecord | null> {
    const { rows } = await this.pool.query<AppointmentRecord>(`SELECT ${COLUMNS} FROM appointments WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async lockById(id: string, tx: Db): Promise<AppointmentRecord | null> {
    const { rows } = await tx.query<AppointmentRecord>(`SELECT ${COLUMNS} FROM appointments WHERE id = $1 FOR UPDATE`, [id]);
    return rows[0] ?? null;
  }

  /**
   * Verrouille le RDV (FOR UPDATE) et calcule, dans le fuseau du médecin, son jour local
   * et celui de `now` : le service compare sans faire d'arithmétique de fuseau en JS.
   */
  async lockForTransition(id: string, now: Date, tx: Db): Promise<LockedAppointment | null> {
    const { rows } = await tx.query<LockedAppointment>(
      `SELECT ${columns('a')},
              to_char(a.starts_at AT TIME ZONE d.timezone, 'YYYY-MM-DD') AS "appointmentDay",
              to_char($2::timestamptz AT TIME ZONE d.timezone, 'YYYY-MM-DD') AS "today"
         FROM appointments a
         JOIN doctors d ON d.id = a.doctor_id
        WHERE a.id = $1
          FOR UPDATE OF a`,
      [id, now],
    );
    return rows[0] ?? null;
  }

  /** Visite sans rendez-vous : créée directement « arrivée », sans créneau. */
  async insertWalkIn(
    input: { doctorId: string; patientId: string; appointmentTypeId: string; arrivedAt: Date; durationMinutes: number; note?: string },
    tx: Db,
  ): Promise<AppointmentRecord> {
    try {
      const { rows } = await tx.query<AppointmentRecord>(
        `INSERT INTO appointments
           (doctor_id, patient_id, appointment_type_id, slot_id, is_walk_in, starts_at, ends_at, status, source,
            idempotency_key, checked_in_at, note)
         VALUES ($1, $2, $3, NULL, true, $4, $4::timestamptz + make_interval(mins => $5), 'checked_in', 'desk',
                 gen_random_uuid(), $4, $6)
         RETURNING ${COLUMNS}`,
        [input.doctorId, input.patientId, input.appointmentTypeId, input.arrivedAt, input.durationMinutes, input.note ?? null],
      );
      return rows[0]!;
    } catch (err) {
      throw translateQueueConflict(err);
    }
  }

  /** Applique un changement de statut, pose l'horodatage associé et incrémente la version. */
  async applyStatus(id: string, to: AppointmentStatus, at: Date, tx: Db): Promise<AppointmentRecord> {
    const timestampColumn = TIMESTAMP_FOR_STATUS[to];
    const setTimestamp = timestampColumn ? `, ${timestampColumn} = $3` : '';
    try {
      const { rows } = await tx.query<AppointmentRecord>(
        `UPDATE appointments
            SET status = $2::appointment_status, version = version + 1 ${setTimestamp}
          WHERE id = $1
          RETURNING ${COLUMNS}`,
        timestampColumn ? [id, to, at] : [id, to],
      );
      return rows[0]!;
    } catch (err) {
      if (isPgError(err) && err.constraint === 'uq_appointments_one_consultation_per_doctor') {
        throw new ConflictError('DOCTOR_BUSY', 'Le médecin a déjà un patient en consultation');
      }
      throw translateQueueConflict(err);
    }
  }

  /** Historique immuable : qui a changé quel statut, et quand. */
  async insertStatusChange(
    change: { appointmentId: string; from: AppointmentStatus | null; to: AppointmentStatus; actorUserId: string | null },
    tx: Db,
  ): Promise<void> {
    try {
      await tx.query(
        `INSERT INTO appointment_status_changes (appointment_id, from_status, to_status, actor_user_id)
         VALUES ($1, $2, $3, $4)`,
        [change.appointmentId, change.from, change.to, change.actorUserId],
      );
    } catch (err) {
      // Jeton encore valide d'un compte supprimé entre-temps : la session n'est plus légitime.
      if (isPgError(err) && err.constraint === 'appointment_status_changes_actor_user_id_fkey') {
        throw new UnauthorizedError('SESSION_INVALID', 'Session invalide, veuillez vous reconnecter');
      }
      throw err;
    }
  }

  /**
   * Arrivées restées ouvertes un jour PRÉCÉDENT (patient jamais appelé ni marqué « reparti ») :
   * elles occupent encore la place du patient en salle d'attente et bloqueraient sa nouvelle arrivée.
   */
  async lockStaleWaiting(patientId: string, now: Date, tx: Db): Promise<AppointmentRecord[]> {
    const { rows } = await tx.query<AppointmentRecord>(
      `SELECT ${columns('a')}
         FROM appointments a
        WHERE a.patient_id = $1
          AND a.status = 'checked_in'
          AND (SELECT (a.starts_at AT TIME ZONE d.timezone)::date < ($2::timestamptz AT TIME ZONE d.timezone)::date
                 FROM doctors d WHERE d.id = a.doctor_id)
          FOR UPDATE OF a`,
      [patientId, now],
    );
    return rows;
  }

  async markCancelled(id: string, reason: string | null, tx: Db): Promise<AppointmentRecord> {
    const { rows } = await tx.query<AppointmentRecord>(
      `UPDATE appointments
          SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, version = version + 1
        WHERE id = $1
        RETURNING ${COLUMNS}`,
      [id, reason],
    );
    return rows[0]!;
  }

  /**
   * RDV d'un ou plusieurs dossiers (compte famille). Keyset (starts_at, id) : à venir en ordre
   * croissant, passés en ordre décroissant. « À venir » dépend aussi de l'état de la visite : une
   * visite terminée (ou un absent) passe à l'historique même si l'heure n'est pas encore passée,
   * et un patient en salle d'attente ou en consultation reste « à venir » après l'heure prévue.
   */
  async listForPatients(params: {
    patientIds: string[];
    scope: 'upcoming' | 'past';
    now: Date;
    limit: number;
    after?: readonly [string, string];
  }): Promise<AppointmentRecord[]> {
    const upcoming = params.scope === 'upcoming';
    const values: unknown[] = [params.patientIds, params.now, params.limit + 1];
    let keyset = '';
    if (params.after) {
      values.push(params.after[0], params.after[1]);
      keyset = `AND (starts_at, id) ${upcoming ? '>' : '<'} ($4::timestamptz, $5::uuid)`;
    }
    const { rows } = await this.pool.query<AppointmentRecord>(
      `SELECT ${COLUMNS} FROM appointments
        WHERE patient_id = ANY($1::uuid[])
          AND ${upcoming ? '' : 'NOT '}(
                status IN ('checked_in', 'in_consultation')
                OR (status NOT IN ('completed', 'no_show') AND starts_at >= $2)
              )
          ${keyset}
        ORDER BY starts_at ${upcoming ? 'ASC' : 'DESC'}, id ${upcoming ? 'ASC' : 'DESC'}
        LIMIT $3`,
      values,
    );
    return rows;
  }

  /** Agenda d'un médecin (index ix_appointments_doctor_time), avec l'identité du patient. */
  async listForDoctor(params: {
    doctorId: string;
    from: Date;
    to: Date;
    limit: number;
    after?: readonly [string, string];
  }): Promise<AgendaRecord[]> {
    const values: unknown[] = [params.doctorId, params.from, params.to, params.limit + 1];
    let keyset = '';
    if (params.after) {
      values.push(params.after[0], params.after[1]);
      keyset = `AND (a.starts_at, a.id) > ($5::timestamptz, $6::uuid)`;
    }
    const { rows } = await this.pool.query<AgendaRecord>(
      `SELECT ${columns('a')}, p.first_name AS "patientFirstName", p.last_name AS "patientLastName", p.phone AS "patientPhone", a.note
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
        WHERE a.doctor_id = $1 AND a.starts_at >= $2 AND a.starts_at < $3
          ${keyset}
        ORDER BY a.starts_at, a.id
        LIMIT $4`,
      values,
    );
    return rows;
  }

  /**
   * Événement (diffusion temps réel) ET notification qui en découle, dans la transaction de l'action :
   * l'un n'existe jamais sans l'autre, et aucun appelant ne peut oublier de prévenir.
   */
  async insertOutboxEvent(event: OutboxEvent, tx: Db): Promise<void> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload) VALUES ($1, $2, $3, $4) RETURNING id::text AS id`,
      [event.aggregateType, event.aggregateId, event.eventType, JSON.stringify(event.payload)],
    );
    const derived = deriveNotification(event.eventType, event.payload);
    if (!derived) return;
    const a = event.payload;
    await this.notifications.insert(
      {
        ...derived,
        doctorId: a.doctorId,
        patientId: a.patientId,
        appointmentId: a.id,
        appointmentTypeId: a.appointmentTypeId,
        startsAt: a.startsAt,
        sourceEventId: rows[0]!.id,
      },
      tx,
    );
  }
}
