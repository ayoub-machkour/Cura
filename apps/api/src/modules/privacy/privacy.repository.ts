/**
 * Mes données : export lisible de tout ce que l'application montre au patient (pour lui et ses proches),
 * et suppression différée du compte. Les identifiants internes et le stockage des fichiers ne sortent pas.
 */
import type { Pool, QueryResultRow } from 'pg';
import type { Locale } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

import type { RawPerson } from './export-format';

export interface AccountRow {
  email: string;
  createdAt: Date;
  locale: Locale;
  passwordHash: string;
  deletionRequestedAt: Date | null;
  deletionDueAt: Date | null;
}

/** Empreinte au format exigé par la base, mais aux paramètres nuls : le hasher la rejette sans calcul, le compte ne s'ouvre plus. */
const DELETED_PASSWORD_HASH = 'scrypt$0$0$0$deleted$deleted';

export class PrivacyRepository {
  constructor(private readonly pool: Pool) {}

  async account(userId: string): Promise<AccountRow | null> {
    const { rows } = await this.pool.query<AccountRow>(
      `SELECT email::text AS email, created_at AS "createdAt", locale, password_hash AS "passwordHash",
              deletion_requested_at AS "deletionRequestedAt", deletion_due_at AS "deletionDueAt"
         FROM users WHERE id = $1 AND is_active`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async requestDeletion(userId: string, now: Date, dueAt: Date): Promise<void> {
    await this.pool.query(
      `UPDATE users SET deletion_requested_at = $2, deletion_due_at = $3 WHERE id = $1 AND is_active AND deletion_requested_at IS NULL`,
      [userId, now, dueAt],
    );
  }

  async cancelDeletion(userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE users SET deletion_requested_at = NULL, deletion_due_at = NULL WHERE id = $1 AND deletion_requested_at IS NOT NULL`,
      [userId],
    );
    return (rowCount ?? 0) > 0;
  }

  async dueDeletions(now: Date, limit: number): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM users WHERE deletion_due_at <= $1 AND is_active ORDER BY deletion_due_at LIMIT $2`,
      [now, limit],
    );
    return rows.map((r) => r.id);
  }

  /**
   * Supprime le COMPTE : plus de connexion (email libéré, mot de passe inutilisable), plus de téléphones,
   * de sessions ni de liens avec les proches ; ses inscriptions en liste d'attente sont retirées.
   * Les dossiers médicaux restent au cabinet (obligation de conservation) : le patient pourra les
   * rattacher à un nouveau compte avec un code du cabinet.
   */
  async deleteAccount(userId: string, now: Date, db: Db): Promise<boolean> {
    const { rows } = await db.query<{ patientId: string | null }>(
      `UPDATE users SET is_active = false, deleted_at = $2, deletion_requested_at = NULL, deletion_due_at = NULL,
                        email = 'compte-supprime-' || id || '@cura.invalid', password_hash = $3
        WHERE id = $1 AND is_active AND deletion_due_at <= $2
        RETURNING patient_id AS "patientId"`,
      [userId, now, DELETED_PASSWORD_HASH],
    );
    if (rows.length === 0) return false;
    await db.query(
      `UPDATE waitlist_entries SET status = 'cancelled'
        WHERE status = 'waiting' AND created_by = $1`,
      [userId],
    );
    await db.query(`DELETE FROM patient_guardians WHERE user_id = $1`, [userId]);
    await db.query(`DELETE FROM push_tokens WHERE user_id = $1`, [userId]);
    await db.query(`UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'access_ended' WHERE user_id = $1 AND revoked_at IS NULL`, [
      userId,
    ]);
    return true;
  }

  /** Dossiers gérés par le compte : le sien d'abord, puis les proches (avec le lien de parenté). */
  async people(userId: string): Promise<{ patientId: string; relationship: string | null }[]> {
    const { rows } = await this.pool.query<{ patientId: string; relationship: string | null }>(
      `SELECT patient_id AS "patientId", NULL AS relationship FROM users WHERE id = $1 AND patient_id IS NOT NULL
       UNION ALL
       SELECT g.patient_id, g.relationship::text FROM patient_guardians g WHERE g.user_id = $1`,
      [userId],
    );
    return rows;
  }

  /** Fuseau du cabinet (celui de son médecin) : toutes les heures de l'export y sont données. */
  async practiceTimezone(): Promise<string> {
    const { rows } = await this.pool.query<{ timezone: string }>(
      `SELECT timezone FROM doctors WHERE is_active ORDER BY created_at LIMIT 1`,
    );
    return rows[0]?.timezone ?? 'Africa/Casablanca';
  }

  /** Colonnes brutes (dates du calendrier en texte AAAA-MM-JJ) : la mise en forme est faite par export-format. */
  async exportPerson(patientId: string): Promise<RawPerson> {
    const q = async <T>(sql: string) => (await this.pool.query<T & QueryResultRow>(sql, [patientId])).rows as T[];
    const [identity, appointments, healthEntries, measurements, lifestyle, medicalProfile, documents, waitlist] = await Promise.all([
      q<RawPerson['identity']>(
        `SELECT first_name AS "firstName", last_name AS "lastName", birth_date::text AS "birthDate", sex, phone,
                email::text AS email, national_id AS "nationalId", coverage, created_at AS "createdAt"
           FROM patients WHERE id = $1`,
      ),
      q<RawPerson['appointments'][number]>(
        `SELECT a.starts_at AS "startsAt", a.ends_at AS "endsAt", a.status::text AS status, t.label AS care,
                'Dr ' || d.first_name || ' ' || d.last_name AS doctor, a.source::text AS "bookedFrom", a.is_walk_in AS "walkIn",
                a.cancelled_at AS "cancelledAt", a.cancel_reason AS "cancelReason", a.note
           FROM appointments a JOIN appointment_types t ON t.id = a.appointment_type_id JOIN doctors d ON d.id = a.doctor_id
          WHERE a.patient_id = $1 ORDER BY a.starts_at`,
      ),
      q<RawPerson['healthEntries'][number]>(
        `SELECT kind, label, year, month, status, relative, detail, updated_at AS "updatedAt"
           FROM health_entries WHERE patient_id = $1 ORDER BY kind, created_at`,
      ),
      q<RawPerson['measurements'][number]>(
        `SELECT measured_on::text AS "measuredOn", height_cm::float8 AS "heightCm", weight_kg::float8 AS "weightKg"
           FROM patient_measurements WHERE patient_id = $1 ORDER BY measured_on`,
      ),
      q<NonNullable<RawPerson['lifestyle']>>(
        `SELECT tobacco, alcohol, activity, updated_at AS "updatedAt" FROM patient_lifestyle WHERE patient_id = $1`,
      ),
      q<NonNullable<RawPerson['medicalProfile']>>(
        `SELECT blood_type AS "bloodType", emergency_contact_name AS "emergencyContactName",
                emergency_contact_phone AS "emergencyContactPhone", notes, updated_at AS "updatedAt"
           FROM patient_medical_profiles WHERE patient_id = $1`,
      ),
      q<RawPerson['documents'][number]>(
        `SELECT title, category, mime_type AS type, size_bytes::int AS "sizeBytes", document_date::text AS "documentDate",
                uploaded_by_role AS "addedBy", created_at AS "addedAt"
           FROM patient_documents WHERE patient_id = $1 ORDER BY created_at`,
      ),
      q<RawPerson['waitlist'][number]>(
        `SELECT 'Dr ' || d.first_name || ' ' || d.last_name AS doctor, w.from_date::text AS "from", w.to_date::text AS "to",
                w.day_period AS moment, w.status, w.created_at AS "createdAt"
           FROM waitlist_entries w JOIN doctors d ON d.id = w.doctor_id WHERE w.patient_id = $1 ORDER BY w.created_at`,
      ),
    ]);
    return {
      identity: identity[0]!,
      appointments,
      healthEntries,
      measurements,
      lifestyle: lifestyle[0] ?? null,
      medicalProfile: medicalProfile[0] ?? null,
      documents,
      waitlist,
    };
  }
}
