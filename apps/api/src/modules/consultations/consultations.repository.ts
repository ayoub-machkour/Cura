/**
 * Suivi des consultations : SQL uniquement. Toutes les requêtes portent sur UN dossier (patient_id).
 */
import type { Pool } from 'pg';
import type { UpdateConsultationRequest } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface ConsultationRecord {
  id: string;
  patientId: string;
  doctorId: string;
  appointmentId: string | null;
  occurredAt: Date;
  reason: string | null;
  examination: string | null;
  diagnosis: string | null;
  plan: string | null;
  patientSummary: string | null;
  authorUserId: string;
  authorName: string;
  asReplacement: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Une étape du suivi : visite vue par le médecin et/ou compte rendu. */
export interface VisitRecordRow {
  key: string;
  at: Date;
  doctorId: string;
  doctorName: string;
  appointmentId: string | null;
  appointmentTypeId: string | null;
  typeLabel: string | null;
  bookedAt: Date | null;
  startsAt: Date | null;
  checkedInAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  isWalkIn: boolean | null;
  consultationId: string | null;
}

/** Rendez-vous auquel rattacher un compte rendu. */
export interface AppointmentForConsultation {
  id: string;
  patientId: string;
  doctorId: string;
  status: string;
  startsAt: Date;
  consultationStartedAt: Date | null;
}

const COLUMNS = `c.id, c.patient_id AS "patientId", c.doctor_id AS "doctorId", c.appointment_id AS "appointmentId",
  c.occurred_at AS "occurredAt", c.reason, c.examination, c.diagnosis, c.plan, c.patient_summary AS "patientSummary",
  c.author_user_id AS "authorUserId", concat_ws(' ', ad.first_name, ad.last_name) AS "authorName",
  c.as_replacement AS "asReplacement", c.created_at AS "createdAt", c.updated_at AS "updatedAt"`;
const FROM = `consultations c JOIN users au ON au.id = c.author_user_id LEFT JOIN doctors ad ON ad.id = au.doctor_id`;

export class ConsultationsRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * Le suivi, plus récent d'abord : les visites vues par le médecin (en consultation ou terminées),
   * avec leur compte rendu s'il existe, et les comptes rendus écrits sans rendez-vous.
   * Keyset sur (at, key).
   */
  async timeline(patientId: string, opts: { limit: number; after?: { at: string; key: string } }): Promise<VisitRecordRow[]> {
    const params: unknown[] = [patientId, opts.limit + 1];
    let cursor = '';
    if (opts.after) {
      params.push(opts.after.at, opts.after.key);
      cursor = `WHERE (t.at, t.key) < ($3::timestamptz, $4::uuid)`;
    }
    const { rows } = await this.pool.query<VisitRecordRow>(
      `SELECT t.*, concat_ws(' ', d.first_name, d.last_name) AS "doctorName"
         FROM (
           SELECT COALESCE(c.id, a.id) AS key, COALESCE(c.occurred_at, a.consultation_started_at, a.starts_at) AS at,
                  a.doctor_id AS "doctorId", a.id AS "appointmentId", a.appointment_type_id AS "appointmentTypeId",
                  ty.label AS "typeLabel", a.created_at AS "bookedAt", a.starts_at AS "startsAt", a.checked_in_at AS "checkedInAt",
                  a.consultation_started_at AS "startedAt", a.completed_at AS "completedAt", a.is_walk_in AS "isWalkIn",
                  c.id AS "consultationId"
             FROM appointments a
             JOIN appointment_types ty ON ty.id = a.appointment_type_id
             LEFT JOIN consultations c ON c.appointment_id = a.id
            WHERE a.patient_id = $1 AND a.status IN ('in_consultation', 'completed')
           UNION ALL
           SELECT c.id, c.occurred_at, c.doctor_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, c.id
             FROM consultations c
            WHERE c.patient_id = $1 AND c.appointment_id IS NULL
         ) t
         JOIN doctors d ON d.id = t."doctorId"
         ${cursor}
        ORDER BY t.at DESC, t.key DESC
        LIMIT $2`,
      params,
    );
    return rows;
  }

  async findMany(patientId: string, ids: string[]): Promise<ConsultationRecord[]> {
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<ConsultationRecord>(
      `SELECT ${COLUMNS} FROM ${FROM} WHERE c.patient_id = $1 AND c.id = ANY($2::uuid[])`,
      [patientId, ids],
    );
    return rows;
  }

  async find(patientId: string, id: string, db: Db = this.pool, forUpdate = false): Promise<ConsultationRecord | null> {
    const { rows } = await db.query<ConsultationRecord>(
      `SELECT ${COLUMNS} FROM ${FROM} WHERE c.patient_id = $1 AND c.id = $2${forUpdate ? ' FOR UPDATE OF c' : ''}`,
      [patientId, id],
    );
    return rows[0] ?? null;
  }

  async findAppointment(appointmentId: string, db: Db): Promise<AppointmentForConsultation | null> {
    const { rows } = await db.query<AppointmentForConsultation>(
      `SELECT id, patient_id AS "patientId", doctor_id AS "doctorId", status, starts_at AS "startsAt",
              consultation_started_at AS "consultationStartedAt"
         FROM appointments WHERE id = $1 FOR UPDATE`,
      [appointmentId],
    );
    return rows[0] ?? null;
  }

  async insert(
    c: {
      patientId: string;
      doctorId: string;
      appointmentId: string | null;
      occurredAt: Date;
      fields: UpdateConsultationRequest;
      authorUserId: string;
      asReplacement: boolean;
    },
    db: Db,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO consultations (patient_id, doctor_id, appointment_id, occurred_at, reason, examination, diagnosis, plan,
                                  patient_summary, author_user_id, as_replacement)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (appointment_id) DO NOTHING
       RETURNING id`,
      [
        c.patientId,
        c.doctorId,
        c.appointmentId,
        c.occurredAt,
        c.fields.reason,
        c.fields.examination,
        c.fields.diagnosis,
        c.fields.plan,
        c.fields.patientSummary,
        c.authorUserId,
        c.asReplacement,
      ],
    );
    return rows[0]?.id ?? '';
  }

  async update(id: string, f: UpdateConsultationRequest, db: Db): Promise<void> {
    await db.query(
      `UPDATE consultations SET reason = $2, examination = $3, diagnosis = $4, plan = $5, patient_summary = $6, version = version + 1
        WHERE id = $1`,
      [id, f.reason, f.examination, f.diagnosis, f.plan, f.patientSummary],
    );
  }

  /** Fusion de dossiers : les comptes rendus suivent le dossier conservé. */
  async mergeInto(source: string, target: string, db: Db): Promise<number> {
    const { rowCount } = await db.query(`UPDATE consultations SET patient_id = $2 WHERE patient_id = $1`, [source, target]);
    return rowCount ?? 0;
  }
}
