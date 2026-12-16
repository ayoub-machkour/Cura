import type { Pool } from 'pg';
import type { Db } from '../../infra/db/transaction';

export interface LoginChallengeRecord {
  id: string;
  userId: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  sentCount: number;
  lastSentAt: Date;
  consumedAt: Date | null;
}

const CHALLENGE_COLUMNS = `
  id, user_id AS "userId", code_hash AS "codeHash", expires_at AS "expiresAt", attempts,
  sent_count AS "sentCount", last_sent_at AS "lastSentAt", consumed_at AS "consumedAt"`;

/** Codes de connexion du personnel et ordinateurs de confiance (tout est stocké haché). */
export class LoginCodeRepository {
  constructor(private readonly pool: Pool) {}

  /** Codes demandés pour ce compte depuis `minutes` minutes (limite anti-devinette). */
  async countRecent(userId: string, minutes: number): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM login_challenges WHERE user_id = $1 AND created_at > now() - make_interval(mins => $2)`,
      [userId, minutes],
    );
    return rows[0]?.n ?? 0;
  }

  /** Nouveau défi ; les précédents encore ouverts pour ce compte ne servent plus. */
  async create(id: string, userId: string, codeHash: string, expiresAt: Date): Promise<void> {
    await this.pool.query(`UPDATE login_challenges SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [userId]);
    await this.pool.query(`INSERT INTO login_challenges (id, user_id, code_hash, expires_at) VALUES ($1, $2, $3, $4)`, [
      id,
      userId,
      codeHash,
      expiresAt,
    ]);
  }

  async findForUpdate(id: string, db: Db): Promise<LoginChallengeRecord | null> {
    const { rows } = await db.query<LoginChallengeRecord>(`SELECT ${CHALLENGE_COLUMNS} FROM login_challenges WHERE id = $1 FOR UPDATE`, [id]);
    return rows[0] ?? null;
  }

  async find(id: string): Promise<LoginChallengeRecord | null> {
    const { rows } = await this.pool.query<LoginChallengeRecord>(`SELECT ${CHALLENGE_COLUMNS} FROM login_challenges WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async recordFailure(id: string, db: Db): Promise<void> {
    await db.query(`UPDATE login_challenges SET attempts = attempts + 1 WHERE id = $1`, [id]);
  }

  async consume(id: string, db: Db): Promise<void> {
    await db.query(`UPDATE login_challenges SET consumed_at = now() WHERE id = $1`, [id]);
  }

  /** Renvoi : nouveau code, même défi (le compteur d'essais continue). */
  async replaceCode(id: string, codeHash: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      `UPDATE login_challenges SET code_hash = $2, expires_at = $3, sent_count = sent_count + 1, last_sent_at = now() WHERE id = $1`,
      [id, codeHash, expiresAt],
    );
  }

  // --- Ordinateurs de confiance ---------------------------------------------------

  async isTrusted(userId: string, tokenHash: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE trusted_devices SET last_used_at = now() WHERE user_id = $1 AND token_hash = $2 AND expires_at > now()`,
      [userId, tokenHash],
    );
    return (rowCount ?? 0) > 0;
  }

  async trust(userId: string, tokenHash: string, expiresAt: Date, userAgent?: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO trusted_devices (user_id, token_hash, expires_at, user_agent) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at, last_used_at = now()`,
      [userId, tokenHash, expiresAt, userAgent?.slice(0, 512) ?? null],
    );
  }

  /** Un seul poste perd sa confiance (mauvais mot de passe pendant un verrou). */
  async forgetDevice(userId: string, tokenHash: string): Promise<void> {
    await this.pool.query(`DELETE FROM trusted_devices WHERE user_id = $1 AND token_hash = $2`, [userId, tokenHash]);
  }

  /** Mot de passe changé ou compte désactivé : plus aucun ordinateur de confiance. */
  async forgetDevices(userId: string, db: Db = this.pool): Promise<void> {
    await db.query(`DELETE FROM trusted_devices WHERE user_id = $1`, [userId]);
  }
}
