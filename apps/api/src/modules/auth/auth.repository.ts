/**
 * Accès aux données des comptes et refresh tokens. SQL uniquement, aucune règle métier.
 * Les violations de contraintes PostgreSQL sont traduites ici en erreurs métier :
 * la couche service ne connaît pas les codes SQLSTATE.
 */
import type { Pool } from 'pg';
import type { Locale, UserRole } from '@cura/shared';
import { BusinessRuleError, ConflictError } from '../../common/errors';
import { type Db, isConstraintViolation } from '../../infra/db/transaction';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  patientId: string | null;
  doctorId: string | null;
  isActive: boolean;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  firstName: string | null;
  lastName: string | null;
  mustChangePassword: boolean;
  /** Bloqué par le cabinet (abus) : connexion refusée avec un message clair. */
  blockedAt: Date | null;
}

export interface NewUser {
  email: string;
  passwordHash: string;
  role: UserRole;
  patientId?: string | null;
  doctorId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  /** Mot de passe donné par quelqu'un d'autre : à remplacer à la première connexion. */
  mustChangePassword?: boolean;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
}

export type RevocationReason = 'rotated' | 'logout' | 'reuse_detected' | 'password_change' | 'practice' | 'access_ended';

const USER_COLUMNS = `
  id, email::text AS email, password_hash AS "passwordHash", role,
  patient_id AS "patientId", doctor_id AS "doctorId", is_active AS "isActive",
  failed_login_attempts AS "failedLoginAttempts", locked_until AS "lockedUntil",
  first_name AS "firstName", last_name AS "lastName", must_change_password AS "mustChangePassword",
  blocked_at AS "blockedAt"`;

export class AuthRepository {
  constructor(private readonly pool: Pool) {}

  async findUserByEmail(email: string, db: Db = this.pool): Promise<UserRecord | null> {
    const { rows } = await db.query<UserRecord>(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email]);
    return rows[0] ?? null;
  }

  /**
   * Nouveau mot de passe. `temporary` : donné par le médecin (réinitialisation), à remplacer à la
   * connexion suivante. Le verrouillage après erreurs est levé.
   */
  async setPassword(userId: string, passwordHash: string, temporary: boolean, db: Db = this.pool): Promise<void> {
    await db.query(
      `UPDATE users SET password_hash = $2, must_change_password = $3, failed_login_attempts = 0, locked_until = NULL, updated_at = now()
        WHERE id = $1`,
      [userId, passwordHash, temporary],
    );
    // Nouveau mot de passe : aucun ordinateur ne reste « de confiance » (code redemandé partout).
    await db.query(`DELETE FROM trusted_devices WHERE user_id = $1`, [userId]);
  }

  /** Ferme toutes les sessions d'un compte (tous appareils). */
  async revokeAllForUser(userId: string, reason: RevocationReason, db: Db = this.pool): Promise<number> {
    const { rowCount } = await db.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId, reason],
    );
    return rowCount ?? 0;
  }

  // --- Mot de passe oublié ---------------------------------------------------------

  /** Un lien a-t-il déjà été demandé il y a moins de `seconds` (anti-envoi en rafale) ? */
  async resetRequestedWithin(userId: string, seconds: number): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM password_reset_tokens WHERE user_id = $1 AND created_at > now() - make_interval(secs => $2) LIMIT 1`,
      [userId, seconds],
    );
    return rows.length > 0;
  }

  /** Nouveau lien : les précédents encore valables ne servent plus (seul le dernier email compte). */
  async createResetToken(userId: string, tokenHash: string, expiresAt: Date, db: Db = this.pool): Promise<void> {
    await db.query(`UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [userId]);
    await db.query(`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`, [userId, tokenHash, expiresAt]);
  }

  /** Utilise le jeton (une seule fois, s'il n'a pas expiré) ; renvoie le compte concerné ou null. */
  async consumeResetToken(tokenHash: string, db: Db = this.pool): Promise<string | null> {
    const { rows } = await db.query<{ userId: string }>(
      `UPDATE password_reset_tokens SET used_at = now()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
        RETURNING user_id AS "userId"`,
      [tokenHash],
    );
    return rows[0]?.userId ?? null;
  }

  /** Langue des emails du compte. */
  async localeOf(userId: string): Promise<Locale> {
    const { rows } = await this.pool.query<{ locale: Locale }>(`SELECT locale FROM users WHERE id = $1`, [userId]);
    return rows[0]?.locale ?? 'fr';
  }

  async findUserById(id: string, db: Db = this.pool): Promise<UserRecord | null> {
    const { rows } = await db.query<UserRecord>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async createUser(input: NewUser, db: Db = this.pool): Promise<UserRecord> {
    try {
      const { rows } = await db.query<UserRecord>(
        `INSERT INTO users (email, password_hash, role, patient_id, doctor_id, first_name, last_name, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${USER_COLUMNS}`,
        [
          input.email,
          input.passwordHash,
          input.role,
          input.patientId ?? null,
          input.doctorId ?? null,
          input.firstName ?? null,
          input.lastName ?? null,
          input.mustChangePassword ?? false,
        ],
      );
      return rows[0]!;
    } catch (err) {
      if (isConstraintViolation(err, 'uq_users_email')) {
        throw new ConflictError('EMAIL_TAKEN', 'Un compte existe déjà avec cet email');
      }
      if (isConstraintViolation(err, 'uq_users_patient')) {
        throw new ConflictError('PATIENT_ALREADY_HAS_ACCOUNT', 'Ce dossier patient est déjà rattaché à un compte');
      }
      if (isConstraintViolation(err, 'uq_users_doctor')) {
        throw new ConflictError('DOCTOR_ALREADY_LINKED', 'Ce médecin possède déjà un compte');
      }
      if (isConstraintViolation(err, 'users_doctor_id_fkey')) {
        throw new BusinessRuleError('DOCTOR_NOT_FOUND', 'Le médecin indiqué n’existe pas');
      }
      throw err;
    }
  }

  /** Incrémente les échecs ; verrouille le compte au-delà du seuil. Atomique (une seule requête). */
  async recordLoginFailure(userId: string, maxAttempts: number, lockMinutes: number): Promise<void> {
    await this.pool.query(
      `UPDATE users
          SET failed_login_attempts = failed_login_attempts + 1,
              locked_until = CASE
                WHEN failed_login_attempts + 1 >= $2 THEN now() + make_interval(mins => $3)
                ELSE locked_until
              END
        WHERE id = $1`,
      [userId, maxAttempts, lockMinutes],
    );
  }

  async recordLoginSuccess(userId: string, newPasswordHash?: string): Promise<void> {
    await this.pool.query(
      `UPDATE users
          SET failed_login_attempts = 0,
              locked_until = NULL,
              last_login_at = now(),
              password_hash = COALESCE($2, password_hash)
        WHERE id = $1`,
      [userId, newPasswordHash ?? null],
    );
  }

  async insertRefreshToken(
    input: { userId: string; familyId: string; tokenHash: string; expiresAt: Date; userAgent?: string; ip?: string },
    db: Db = this.pool,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [input.userId, input.familyId, input.tokenHash, input.expiresAt, input.userAgent?.slice(0, 512) ?? null, input.ip ?? null],
    );
    return rows[0]!.id;
  }

  /** Verrouille la ligne : deux rafraîchissements simultanés du même jeton sont sérialisés. */
  async findRefreshTokenForUpdate(tokenHash: string, db: Db): Promise<RefreshTokenRecord | null> {
    const { rows } = await db.query<RefreshTokenRecord>(
      `SELECT id, user_id AS "userId", family_id AS "familyId", expires_at AS "expiresAt",
              revoked_at AS "revokedAt", revoked_reason AS "revokedReason"
         FROM refresh_tokens
        WHERE token_hash = $1
          FOR UPDATE`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  async findFamilyByTokenHash(tokenHash: string): Promise<{ familyId: string; userId: string } | null> {
    const { rows } = await this.pool.query<{ familyId: string; userId: string }>(
      `SELECT family_id AS "familyId", user_id AS "userId" FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  async revokeToken(id: string, reason: RevocationReason, replacedBy: string | null, db: Db): Promise<void> {
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2, replaced_by = $3
        WHERE id = $1 AND revoked_at IS NULL`,
      [id, reason, replacedBy],
    );
  }

  async revokeFamily(familyId: string, reason: RevocationReason, db: Db = this.pool): Promise<number> {
    const { rowCount } = await db.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2
        WHERE family_id = $1 AND revoked_at IS NULL`,
      [familyId, reason],
    );
    return rowCount ?? 0;
  }
}
