import type { Pool } from 'pg';
import type { PracticeAccessKind } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface PracticeAccessRecord {
  id: string;
  userId: string;
  kind: PracticeAccessKind;
  firstName: string;
  lastName: string;
  email: string;
  startsOn: string; // YYYY-MM-DD
  endsOn: string;
  revokedAt: Date | null;
}

const COLUMNS = `
  a.id, a.user_id AS "userId", a.kind, a.first_name AS "firstName", a.last_name AS "lastName", u.email::text AS email,
  to_char(a.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(a.ends_on, 'YYYY-MM-DD') AS "endsOn", a.revoked_at AS "revokedAt"`;

/** Nombre maximal d'accès renvoyés par la liste de l'équipe (en cours, à venir, puis récents). */
export const TEAM_LIST_LIMIT = 50;

export class TeamRepository {
  constructor(private readonly pool: Pool) {}

  async create(
    input: { userId: string; kind: PracticeAccessKind; firstName: string; lastName: string; startsOn: string; endsOn: string; createdBy: string },
    db: Db = this.pool,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO practice_access (user_id, kind, first_name, last_name, starts_on, ends_on, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [input.userId, input.kind, input.firstName, input.lastName, input.startsOn, input.endsOn, input.createdBy],
    );
    return rows[0]!.id;
  }

  async findById(id: string, db: Db = this.pool): Promise<PracticeAccessRecord | null> {
    const { rows } = await db.query<PracticeAccessRecord>(
      `SELECT ${COLUMNS} FROM practice_access a JOIN users u ON u.id = a.user_id WHERE a.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Accès d'un compte, le plus pertinent d'abord : en cours, puis à venir, puis le plus récent. */
  async forUser(userId: string, today: string, db: Db = this.pool): Promise<PracticeAccessRecord[]> {
    const { rows } = await db.query<PracticeAccessRecord>(
      `SELECT ${COLUMNS} FROM practice_access a JOIN users u ON u.id = a.user_id
        WHERE a.user_id = $1
        ORDER BY (a.revoked_at IS NULL AND a.starts_on <= $2::date AND a.ends_on >= $2::date) DESC,
                 (a.revoked_at IS NULL AND a.starts_on > $2::date) DESC, a.ends_on DESC
        LIMIT 5`,
      [userId, today],
    );
    return rows;
  }

  async list(today: string): Promise<PracticeAccessRecord[]> {
    const { rows } = await this.pool.query<PracticeAccessRecord>(
      `SELECT ${COLUMNS} FROM practice_access a JOIN users u ON u.id = a.user_id
        ORDER BY (a.revoked_at IS NULL AND a.ends_on >= $1::date) DESC, a.starts_on DESC, a.id
        LIMIT ${TEAM_LIST_LIMIT}`,
      [today],
    );
    return rows;
  }

  async updatePeriod(id: string, startsOn: string, endsOn: string, db: Db = this.pool): Promise<boolean> {
    const { rowCount } = await db.query(`UPDATE practice_access SET starts_on = $2, ends_on = $3 WHERE id = $1 AND revoked_at IS NULL`, [
      id,
      startsOn,
      endsOn,
    ]);
    return rowCount === 1;
  }

  async revoke(id: string, at: Date, db: Db = this.pool): Promise<boolean> {
    const { rowCount } = await db.query(`UPDATE practice_access SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL`, [id, at]);
    return rowCount === 1;
  }
}
