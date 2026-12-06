import type { Pool } from 'pg';
import type { Locale } from '@cura/shared';
import type { UserRole } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface AccountRecord {
  id: string;
  email: string;
  role: UserRole;
  patientId: string | null;
  doctorId: string | null;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  firstName: string | null;
  lastName: string | null;
  mustChangePassword: boolean;
}

const COLUMNS = `
  id, email::text AS email, role, patient_id AS "patientId", doctor_id AS "doctorId",
  is_active AS "isActive", last_login_at AS "lastLoginAt", created_at AS "createdAt",
  first_name AS "firstName", last_name AS "lastName", must_change_password AS "mustChangePassword"`;

export class UsersRepository {
  constructor(private readonly pool: Pool) {}

  /** Comptes par ordre alphabétique d'email (keyset email, id). */
  async list(params: { roles: UserRole[]; limit: number; after?: readonly [string, string] }): Promise<AccountRecord[]> {
    const values: unknown[] = [params.roles, params.limit + 1];
    let keyset = '';
    if (params.after) {
      values.push(params.after[0], params.after[1]);
      keyset = `AND (email::text, id) > ($3, $4::uuid)`;
    }
    const { rows } = await this.pool.query<AccountRecord>(
      `SELECT ${COLUMNS} FROM users
        WHERE role = ANY($1::user_role[]) ${keyset}
        ORDER BY email::text, id
        LIMIT $2`,
      values,
    );
    return rows;
  }

  /** Langue du compte : les rappels écrits par le serveur partent dans cette langue. */
  async setLocale(userId: string, locale: Locale): Promise<void> {
    await this.pool.query(`UPDATE users SET locale = $2 WHERE id = $1 AND locale <> $2`, [userId, locale]);
  }

  async setActive(userId: string, active: boolean, db: Db): Promise<AccountRecord | null> {
    const { rows } = await db.query<AccountRecord>(
      `UPDATE users SET is_active = $2, failed_login_attempts = 0, locked_until = NULL WHERE id = $1 RETURNING ${COLUMNS}`,
      [userId, active],
    );
    return rows[0] ?? null;
  }

  /**
   * Comptes actifs d'un rôle, sous verrou (transaction) : deux créations simultanées ne dépassent
   * pas la limite.
   */
  async lockAndCountActive(role: UserRole, db: Db): Promise<number> {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('users:' || $1))`, [role]);
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE role = $1 AND is_active`, [role]);
    return rows[0]!.n;
  }

  async findById(userId: string, db: Db = this.pool): Promise<AccountRecord | null> {
    const { rows } = await db.query<AccountRecord>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [userId]);
    return rows[0] ?? null;
  }

  /** Ferme toutes les sessions (tous appareils) : aucun refresh possible. */
  async revokeAllRefreshTokens(userId: string, db: Db): Promise<number> {
    const { rowCount } = await db.query(
      `UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'practice' WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    return rowCount ?? 0;
  }
}
