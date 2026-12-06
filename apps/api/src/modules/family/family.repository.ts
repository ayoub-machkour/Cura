import type { Pool } from 'pg';
import { type FamilyRelationship, LIMITS } from '@cura/shared';
import { ConflictError } from '../../common/errors';
import { type Db, isConstraintViolation } from '../../infra/db/transaction';
import type { PatientRecord } from '../patients/patients.repository';

export interface DependentRecord extends PatientRecord {
  relationship: FamilyRelationship;
}

export interface PersonRow {
  id: string;
  firstName: string;
  lastName: string;
  birthDate: string;
}
export interface GuardianRow {
  userId: string;
  email: string;
  holder: PersonRow | null;
  relationship: FamilyRelationship;
  since: Date;
}
export interface ManagedRow {
  patient: PersonRow;
  relationship: FamilyRelationship;
  since: Date;
}

const person = (alias: string) =>
  `json_build_object('id', ${alias}.id, 'firstName', ${alias}.first_name, 'lastName', ${alias}.last_name, 'birthDate', ${alias}.birth_date)`;

export class FamilyRepository {
  constructor(private readonly pool: Pool) {}

  /** Événement « proche ajouté depuis l'application » (outbox : diffusé en direct au cabinet). */
  async insertMemberAddedEvent(data: { patientId: string; guardianPatientId: string; linked: boolean }, db: Db): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('patient', $1, 'family.member_added', $2) RETURNING id::text AS id`,
      [data.patientId, JSON.stringify(data)],
    );
    return rows[0]!.id;
  }

  /** Comptes qui gèrent ce dossier, avec le dossier de leur titulaire s'il en a un. */
  async guardiansOf(patientId: string): Promise<GuardianRow[]> {
    const { rows } = await this.pool.query<GuardianRow>(
      `SELECT g.user_id AS "userId", u.email::text AS email, g.relationship, g.created_at AS since,
              CASE WHEN h.id IS NULL THEN NULL ELSE ${person('h')} END AS holder
         FROM patient_guardians g
         JOIN users u ON u.id = g.user_id
         LEFT JOIN patients h ON h.id = u.patient_id AND h.deleted_at IS NULL
        WHERE g.patient_id = $1
        ORDER BY g.created_at, g.user_id`,
      [patientId],
    );
    return rows;
  }

  /** Proches gérés par le compte dont ce dossier est le titulaire. */
  async managedBy(holderPatientId: string): Promise<ManagedRow[]> {
    const { rows } = await this.pool.query<ManagedRow>(
      `SELECT ${person('p')} AS patient, g.relationship, g.created_at AS since
         FROM users u
         JOIN patient_guardians g ON g.user_id = u.id
         JOIN patients p ON p.id = g.patient_id AND p.deleted_at IS NULL
        WHERE u.patient_id = $1
        ORDER BY p.birth_date, p.first_name
        LIMIT $2`,
      [holderPatientId, LIMITS.maxDependents],
    );
    return rows;
  }

  async isGuardian(userId: string, patientId: string, db: Db = this.pool): Promise<boolean> {
    const { rowCount } = await db.query(`SELECT 1 FROM patient_guardians WHERE user_id = $1 AND patient_id = $2`, [userId, patientId]);
    return (rowCount ?? 0) > 0;
  }

  async dependentIds(userId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ patientId: string }>(
      `SELECT patient_id AS "patientId" FROM patient_guardians WHERE user_id = $1`,
      [userId],
    );
    return rows.map((r) => r.patientId);
  }

  async listDependents(userId: string): Promise<DependentRecord[]> {
    const { rows } = await this.pool.query<DependentRecord>(
      `SELECT p.id, p.first_name AS "firstName", p.last_name AS "lastName", p.birth_date AS "birthDate", p.sex,
              p.phone, p.email::text AS email, p.national_id AS "nationalId", p.coverage, p.created_at AS "createdAt",
              g.relationship
         FROM patient_guardians g
         JOIN patients p ON p.id = g.patient_id AND p.deleted_at IS NULL
        WHERE g.user_id = $1
        ORDER BY p.birth_date, p.first_name
        LIMIT $2`,
      [userId, LIMITS.maxDependents],
    );
    return rows;
  }

  /** Verrouille le compte titulaire : les ajouts simultanés de proches sont sérialisés (limite fiable). */
  async lockGuardianAndCount(userId: string, db: Db): Promise<number> {
    await db.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM patient_guardians WHERE user_id = $1`, [userId]);
    return rows[0]?.n ?? 0;
  }

  async link(input: { userId: string; patientId: string; relationship: FamilyRelationship; createdBy: string }, db: Db): Promise<void> {
    try {
      await db.query(
        `INSERT INTO patient_guardians (user_id, patient_id, relationship, created_by) VALUES ($1, $2, $3, $4)`,
        [input.userId, input.patientId, input.relationship, input.createdBy],
      );
    } catch (err) {
      if (isConstraintViolation(err, 'pk_patient_guardians')) {
        throw new ConflictError('ALREADY_LINKED', 'Cette personne est déjà rattachée à ce compte famille');
      }
      throw err;
    }
  }

  async unlink(userId: string, patientId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(`DELETE FROM patient_guardians WHERE user_id = $1 AND patient_id = $2`, [userId, patientId]);
    return (rowCount ?? 0) > 0;
  }
}
