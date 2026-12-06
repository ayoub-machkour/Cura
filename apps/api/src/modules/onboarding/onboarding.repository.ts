/**
 * Invitations d'activation de compte. SQL uniquement : seule l'empreinte du code est stockée.
 */
import type { Pool } from 'pg';
import type { FamilyRelationship, STAFF_ROLES } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

type StaffRole = (typeof STAFF_ROLES)[number];

export interface InvitationRecord {
  id: string;
  patientId: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  failedAttempts: number;
}

export class OnboardingRepository {
  constructor(private readonly pool: Pool) {}

  /** Verrouille le dossier : deux invitations simultanées pour un même patient sont sérialisées. */
  async lockPatient(patientId: string, db: Db): Promise<{ birthDate: string } | null> {
    const { rows } = await db.query<{ birthDate: string }>(
      `SELECT birth_date AS "birthDate" FROM patients WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [patientId],
    );
    return rows[0] ?? null;
  }

  async revokeActive(patientId: string, db: Db): Promise<void> {
    await db.query(
      `UPDATE patient_invitations SET revoked_at = now() WHERE patient_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
      [patientId],
    );
  }

  async insert(input: { patientId: string; codeHash: string; createdBy: string; expiresAt: Date }, db: Db): Promise<void> {
    await db.query(
      `INSERT INTO patient_invitations (patient_id, code_hash, created_by, expires_at) VALUES ($1, $2, $3, $4)`,
      [input.patientId, input.codeHash, input.createdBy, input.expiresAt],
    );
  }

  /** Verrouille l'invitation : deux tentatives simultanées avec le même code sont sérialisées. */
  async lockByCodeHash(codeHash: string, db: Db): Promise<InvitationRecord | null> {
    const { rows } = await db.query<InvitationRecord>(
      `SELECT id, patient_id AS "patientId", expires_at AS "expiresAt", used_at AS "usedAt",
              revoked_at AS "revokedAt", failed_attempts AS "failedAttempts"
         FROM patient_invitations
        WHERE code_hash = $1
          FOR UPDATE`,
      [codeHash],
    );
    return rows[0] ?? null;
  }

  async recordFailedAttempt(id: string, db: Db): Promise<number> {
    const { rows } = await db.query<{ failedAttempts: number }>(
      `UPDATE patient_invitations SET failed_attempts = failed_attempts + 1 WHERE id = $1 RETURNING failed_attempts AS "failedAttempts"`,
      [id],
    );
    return rows[0]?.failedAttempts ?? 0;
  }

  /** Code utilisé : par quel compte, et pour quoi (activer le compte du patient, ou le rattacher à une famille). */
  async markUsed(id: string, use: { userId: string; purpose: 'account' | 'family_link' }, db: Db): Promise<void> {
    await db.query(`UPDATE patient_invitations SET used_at = now(), used_by = $2, used_for = $3 WHERE id = $1`, [id, use.userId, use.purpose]);
  }

  /** Comptes qui accèdent au dossier depuis l'application, avec le code utilisé et qui l'a généré. */
  async appAccess(patientId: string): Promise<AppAccessRow[]> {
    const { rows } = await this.pool.query<AppAccessRow>(
      `WITH access AS (
         SELECT u.id AS user_id, 'own_account' AS kind, NULL::family_relationship AS relationship, u.created_at AS since
           FROM users u WHERE u.patient_id = $1 AND (u.is_active OR u.blocked_at IS NOT NULL)
         UNION ALL
         SELECT g.user_id, 'family', g.relationship, g.created_at
           FROM patient_guardians g JOIN users u ON u.id = g.user_id AND (u.is_active OR u.blocked_at IS NOT NULL)
          WHERE g.patient_id = $1
       )
       SELECT a.user_id AS "userId", a.kind, a.relationship, a.since, u.email::text AS email,
              u.last_login_at AS "lastLoginAt", u.blocked_at AS "blockedAt", u.blocked_reason AS "blockedReason",
              i.created_at AS "codeIssuedAt", ${ISSUER} AS "issuerLabel", s.role AS "issuerRole"
         FROM access a
         JOIN users u ON u.id = a.user_id
         LEFT JOIN LATERAL (
           SELECT * FROM patient_invitations i
            WHERE i.patient_id = $1 AND i.used_by = a.user_id
              AND i.used_for = CASE a.kind WHEN 'own_account' THEN 'account' ELSE 'family_link' END
            ORDER BY i.used_at DESC LIMIT 1
         ) i ON true
         LEFT JOIN users s ON s.id = i.created_by
        ORDER BY a.kind DESC, a.since`,
      [patientId],
    );
    return rows;
  }

  /** Code généré, ni utilisé, ni révoqué, ni expiré. */
  async pendingInvitation(patientId: string, now: Date): Promise<PendingInvitationRow | null> {
    const { rows } = await this.pool.query<PendingInvitationRow>(
      `SELECT i.created_at AS "issuedAt", i.expires_at AS "expiresAt", ${ISSUER} AS "issuerLabel", s.role AS "issuerRole"
         FROM patient_invitations i LEFT JOIN users s ON s.id = i.created_by
        WHERE i.patient_id = $1 AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $2
        ORDER BY i.created_at DESC LIMIT 1`,
      [patientId, now],
    );
    return rows[0] ?? null;
  }

  /** Destinataires de l'alerte d'accès : email du dossier et compte actif du patient (sans doublon). */
  async alertRecipients(patientId: string, db: Db = this.pool): Promise<{ email: string; firstName: string }[]> {
    const { rows } = await db.query<{ email: string; firstName: string }>(
      `SELECT DISTINCT e.email, p.first_name AS "firstName"
         FROM patients p
         CROSS JOIN LATERAL (
           SELECT lower(p.email::text) AS email WHERE p.email IS NOT NULL
           UNION
           SELECT lower(u.email::text) FROM users u WHERE u.patient_id = p.id AND u.is_active
         ) e
        WHERE p.id = $1`,
      [patientId],
    );
    return rows;
  }

  /** Retire l'accès d'un compte au dossier. Compte du patient : désactivé. Proche : lien supprimé. */
  /** Le compte accède-t-il à ce dossier (le sien, ou un proche qu'il gère), même bloqué ? */
  async hasAccess(patientId: string, userId: string, db: Db): Promise<boolean> {
    const { rows } = await db.query(
      `SELECT 1 FROM users u
        WHERE u.id = $2 AND u.role = 'patient' AND (u.is_active OR u.blocked_at IS NOT NULL)
          AND (u.patient_id = $1 OR EXISTS (SELECT 1 FROM patient_guardians g WHERE g.user_id = u.id AND g.patient_id = $1))
        FOR UPDATE OF u`,
      [patientId, userId],
    );
    return rows.length > 0;
  }

  /** Bloque le compte (inactif, motif noté) et ferme ses sessions. false s'il l'était déjà. */
  async block(userId: string, reason: string, actorId: string, db: Db): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE users SET is_active = false, blocked_at = now(), blocked_reason = $2, blocked_by = $3, updated_at = now()
        WHERE id = $1 AND blocked_at IS NULL`,
      [userId, reason, actorId],
    );
    await db.query(`UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'practice' WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
    return (rowCount ?? 0) > 0;
  }

  /** Lève le blocage : le compte se reconnecte avec son mot de passe. false s'il n'était pas bloqué. */
  async unblock(userId: string, db: Db): Promise<boolean> {
    const { rowCount } = await db.query(
      `UPDATE users SET is_active = true, blocked_at = NULL, blocked_reason = NULL, blocked_by = NULL, updated_at = now()
        WHERE id = $1 AND blocked_at IS NOT NULL`,
      [userId],
    );
    return (rowCount ?? 0) > 0;
  }

  async revokeAccess(patientId: string, userId: string, db: Db): Promise<'own_account' | 'family' | null> {
    const own = await db.query(`UPDATE users SET is_active = false WHERE id = $1 AND patient_id = $2 AND is_active`, [userId, patientId]);
    if (own.rowCount) {
      await db.query(
        `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'practice' WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
      return 'own_account';
    }
    const family = await db.query(`DELETE FROM patient_guardians WHERE user_id = $1 AND patient_id = $2`, [userId, patientId]);
    return family.rowCount ? 'family' : null;
  }
}

/** Nom du membre du personnel (accès temporaire, médecin) ou, à défaut, son email. */
const ISSUER = `COALESCE(
  (SELECT pa.first_name || ' ' || pa.last_name FROM practice_access pa WHERE pa.user_id = s.id ORDER BY pa.starts_on DESC LIMIT 1),
  (SELECT 'Dr ' || d.first_name || ' ' || d.last_name FROM doctors d WHERE d.id = s.doctor_id),
  s.email::text)`;

export interface AppAccessRow {
  userId: string;
  kind: 'own_account' | 'family';
  relationship: FamilyRelationship | null;
  since: Date;
  email: string;
  lastLoginAt: Date | null;
  blockedAt: Date | null;
  blockedReason: string | null;
  codeIssuedAt: Date | null;
  issuerLabel: string | null;
  issuerRole: StaffRole | null;
}

export interface PendingInvitationRow {
  issuedAt: Date;
  expiresAt: Date;
  issuerLabel: string | null;
  issuerRole: StaffRole | null;
}
