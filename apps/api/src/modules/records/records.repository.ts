/**
 * Rapprochement et fusion de dossiers. SQL uniquement ; violations de contraintes traduites ici.
 */
import type { Pool } from 'pg';
import { ConflictError } from '../../common/errors';
import { type Db, isPgError } from '../../infra/db/transaction';
import type { PatientRecord } from '../patients/patients.repository';

export interface LinkRequestRecord {
  id: string;
  sourcePatientId: string;
  targetPatientId: string;
  reason: 'auto_match' | 'staff';
  status: 'pending' | 'approved' | 'rejected';
  createdAt: Date;
}

export interface LinkRequestView {
  id: string;
  reason: 'auto_match' | 'staff';
  createdAt: Date;
  source: PatientRecord;
  target: PatientRecord;
  sourceHasAccount: boolean;
}

/** Nombre maximal de dossiers candidats proposés pour une inscription. */
const MAX_CANDIDATES = 5;

const patientJson = (alias: string) => `json_build_object(
  'id', ${alias}.id, 'firstName', ${alias}.first_name, 'lastName', ${alias}.last_name,
  'birthDate', to_char(${alias}.birth_date, 'YYYY-MM-DD'), 'sex', ${alias}.sex, 'phone', ${alias}.phone,
  'email', ${alias}.email::text, 'nationalId', ${alias}.national_id, 'coverage', ${alias}.coverage, 'createdAt', ${alias}.created_at)`;

export class RecordsRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * À l'inscription : dossiers historiques SANS compte portant les mêmes nom, prénom et date
   * de naissance → demandes de rapprochement pour le secrétariat. Rien n'est révélé au patient.
   */
  /**
   * Correspondance FORTE (même CIN) : demande de rapprochement vers ce dossier précis,
   * s'il n'a pas déjà son propre compte (deux comptes ne se fusionnent pas).
   */
  async createMatchRequestTo(sourcePatientId: string, targetPatientId: string, db: Db): Promise<boolean> {
    const { rowCount } = await db.query(
      `INSERT INTO patient_link_requests (source_patient_id, target_patient_id, reason)
       SELECT $1::uuid, $2::uuid, 'auto_match'
        WHERE $1::uuid <> $2::uuid
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.patient_id = $2::uuid)
       ON CONFLICT DO NOTHING`,
      [sourcePatientId, targetPatientId],
    );
    return (rowCount ?? 0) > 0;
  }

  async createAutoMatchRequests(sourcePatientId: string, db: Db): Promise<number> {
    const { rowCount } = await db.query(
      `INSERT INTO patient_link_requests (source_patient_id, target_patient_id, reason)
       SELECT s.id, p.id, 'auto_match'
         FROM patients s
         JOIN patients p
           ON p.id <> s.id
          AND p.deleted_at IS NULL
          AND lower(p.last_name) = lower(s.last_name)
          AND lower(p.first_name) = lower(s.first_name)
          AND p.birth_date = s.birth_date
        WHERE s.id = $1
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.patient_id = p.id)
        ORDER BY p.created_at
        LIMIT ${MAX_CANDIDATES}
       ON CONFLICT DO NOTHING`,
      [sourcePatientId],
    );
    return rowCount ?? 0;
  }

  async createStaffRequest(input: { sourcePatientId: string; targetPatientId: string; createdBy: string }, db: Db): Promise<string> {
    try {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO patient_link_requests (source_patient_id, target_patient_id, reason, created_by)
         VALUES ($1, $2, 'staff', $3) RETURNING id`,
        [input.sourcePatientId, input.targetPatientId, input.createdBy],
      );
      return rows[0]!.id;
    } catch (err) {
      if (isPgError(err) && err.constraint === 'uq_link_requests_pending_pair') {
        throw new ConflictError('ALREADY_REQUESTED', 'Un rapprochement de ces deux dossiers est déjà en attente');
      }
      throw err;
    }
  }

  async listPending(limit: number, after?: readonly [string, string]): Promise<LinkRequestView[]> {
    const values: unknown[] = [limit + 1];
    let keyset = '';
    if (after) {
      values.push(after[0], after[1]);
      keyset = `AND (r.created_at, r.id) > ($2::timestamptz, $3::uuid)`;
    }
    type JsonPatient = Omit<PatientRecord, 'createdAt'> & { createdAt: string };
    const { rows } = await this.pool.query<Omit<LinkRequestView, 'source' | 'target'> & { source: JsonPatient; target: JsonPatient }>(
      `SELECT r.id, r.reason, r.created_at AS "createdAt",
              ${patientJson('s')} AS source, ${patientJson('t')} AS target,
              EXISTS (SELECT 1 FROM users u WHERE u.patient_id = s.id) AS "sourceHasAccount"
         FROM patient_link_requests r
         JOIN patients s ON s.id = r.source_patient_id
         JOIN patients t ON t.id = r.target_patient_id
        WHERE r.status = 'pending' ${keyset}
        ORDER BY r.created_at, r.id
        LIMIT $1`,
      values,
    );
    // json_build_object renvoie les dates en chaînes : on les remet en Date (contrat PatientRecord).
    const toRecord = (p: JsonPatient): PatientRecord => ({ ...p, createdAt: new Date(p.createdAt) });
    return rows.map((r) => ({ ...r, source: toRecord(r.source), target: toRecord(r.target) }));
  }

  async lockRequest(id: string, db: Db): Promise<LinkRequestRecord | null> {
    const { rows } = await db.query<LinkRequestRecord>(
      `SELECT id, source_patient_id AS "sourcePatientId", target_patient_id AS "targetPatientId", reason, status, created_at AS "createdAt"
         FROM patient_link_requests WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  async decide(id: string, status: 'approved' | 'rejected', actorId: string, db: Db): Promise<void> {
    await db.query(`UPDATE patient_link_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, status, actorId]);
  }

  /** Les autres demandes en attente impliquant le dossier fusionné deviennent sans objet. */
  async closeOtherPending(patientId: string, exceptId: string, actorId: string, db: Db): Promise<void> {
    await db.query(
      `UPDATE patient_link_requests SET status = 'rejected', decided_by = $3, decided_at = now()
        WHERE status = 'pending' AND id <> $2 AND (source_patient_id = $1 OR target_patient_id = $1)`,
      [patientId, exceptId, actorId],
    );
  }

  /** Verrouille les dossiers dans un ordre déterministe (pas d'interblocage entre deux fusions). */
  async lockActivePatients(ids: string[], db: Db): Promise<Set<string>> {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM patients WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
      [ids],
    );
    return new Set(rows.map((r) => r.id));
  }

  async hasAccount(patientId: string, db: Db): Promise<boolean> {
    const { rowCount } = await db.query(`SELECT 1 FROM users WHERE patient_id = $1`, [patientId]);
    return (rowCount ?? 0) > 0;
  }

  async moveAppointments(sourceId: string, targetId: string, db: Db): Promise<number> {
    try {
      const { rowCount } = await db.query(`UPDATE appointments SET patient_id = $2 WHERE patient_id = $1`, [sourceId, targetId]);
      return rowCount ?? 0;
    } catch (err) {
      if (isPgError(err) && (err.constraint === 'ex_appointments_patient_overlap' || err.constraint === 'uq_appointments_patient_in_queue' || err.constraint === 'uq_appointments_idempotency')) {
        throw new ConflictError(
          'MERGE_CONFLICT',
          'Les deux dossiers ont des rendez-vous au même moment. Annulez le rendez-vous en double, puis validez à nouveau.',
        );
      }
      throw err;
    }
  }

  /** Les proches qui géraient le dossier fusionné gèrent désormais le dossier historique. */
  async moveGuardianships(sourceId: string, targetId: string, db: Db): Promise<void> {
    await db.query(
      `INSERT INTO patient_guardians (user_id, patient_id, relationship, created_by, created_at)
       SELECT user_id, $2, relationship, created_by, created_at FROM patient_guardians WHERE patient_id = $1
       ON CONFLICT DO NOTHING`,
      [sourceId, targetId],
    );
    await db.query(`DELETE FROM patient_guardians WHERE patient_id = $1`, [sourceId]);
  }

  /** Rattache le(s) compte(s) au dossier historique ; retourne les comptes concernés. */
  async moveAccounts(sourceId: string, targetId: string, db: Db): Promise<string[]> {
    const { rows } = await db.query<{ id: string }>(`UPDATE users SET patient_id = $2 WHERE patient_id = $1 RETURNING id`, [sourceId, targetId]);
    return rows.map((r) => r.id);
  }

  /** Un compte ne peut pas être « tuteur » de son propre dossier (cas d'un ancien dossier ajouté en famille). */
  async removeSelfGuardianships(patientId: string, db: Db): Promise<void> {
    await db.query(
      `DELETE FROM patient_guardians g USING users u WHERE g.patient_id = $1 AND u.id = g.user_id AND u.patient_id = $1`,
      [patientId],
    );
  }

  async revokeInvitations(patientIds: string[], db: Db): Promise<void> {
    await db.query(
      `UPDATE patient_invitations SET revoked_at = now() WHERE patient_id = ANY($1::uuid[]) AND used_at IS NULL AND revoked_at IS NULL`,
      [patientIds],
    );
  }

  /**
   * Archive le dossier fusionné (jamais supprimé : traçabilité), puis complète les champs
   * vides du dossier historique (l'ordre évite le conflit d'unicité sur le n° d'identité).
   */
  async archiveAndComplete(sourceId: string, targetId: string, db: Db): Promise<void> {
    await db.query(`UPDATE patients SET deleted_at = now(), merged_into = $2 WHERE id = $1`, [sourceId, targetId]);
    await db.query(
      `UPDATE patients t SET
          email = COALESCE(t.email, s.email),
          sex = COALESCE(t.sex, s.sex),
          national_id = COALESCE(t.national_id, s.national_id),
          coverage = COALESCE(t.coverage, s.coverage)
         FROM patients s
        WHERE t.id = $2 AND s.id = $1`,
      [sourceId, targetId],
    );
  }
}
