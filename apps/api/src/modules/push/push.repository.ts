import type { Pool } from 'pg';
import { type Locale, MAX_PUSH_DEVICES } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface PushTokenRecord {
  id: string;
  platform: 'ios' | 'android';
  createdAt: Date;
  lastSeenAt: Date;
}

export interface DeliverableToken {
  id: string;
  token: string;
}

export class PushRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * Enregistre (ou rafraîchit) l'appareil pour ce compte. Un appareil passé à un autre compte
   * lui est réattribué. Au-delà de MAX_PUSH_DEVICES, les plus anciens sont retirés.
   */
  async register(userId: string, token: string, platform: 'ios' | 'android', db: Db): Promise<PushTokenRecord> {
    const { rows } = await db.query<PushTokenRecord>(
      `INSERT INTO push_tokens (user_id, token, platform)
       VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE
         SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, disabled_at = NULL, last_seen_at = now()
       RETURNING id, platform, created_at AS "createdAt", last_seen_at AS "lastSeenAt"`,
      [userId, token, platform],
    );
    await db.query(
      `DELETE FROM push_tokens WHERE id IN (
         SELECT id FROM push_tokens WHERE user_id = $1 ORDER BY last_seen_at DESC, id OFFSET $2
       )`,
      [userId, MAX_PUSH_DEVICES],
    );
    return rows[0]!;
  }

  async unregister(userId: string, token: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(`DELETE FROM push_tokens WHERE user_id = $1 AND token = $2`, [userId, token]);
    return (rowCount ?? 0) > 0;
  }

  async listActive(userId: string): Promise<PushTokenRecord[]> {
    const { rows } = await this.pool.query<PushTokenRecord>(
      `SELECT id, platform, created_at AS "createdAt", last_seen_at AS "lastSeenAt"
         FROM push_tokens WHERE user_id = $1 AND disabled_at IS NULL
        ORDER BY last_seen_at DESC LIMIT $2`,
      [userId, MAX_PUSH_DEVICES],
    );
    return rows;
  }

  /** Téléphones actifs d'un patient et des proches qui gèrent son dossier, les plus récents d'abord. */
  async devicesForPatient(patientId: string, limit = 20): Promise<(DeliverableToken & { locale: Locale })[]> {
    const { rows } = await this.pool.query<DeliverableToken & { locale: Locale }>(
      `SELECT t.id, t.token, u.locale
         FROM push_tokens t
         JOIN users u ON u.id = t.user_id AND u.is_active
        WHERE t.disabled_at IS NULL
          AND (u.patient_id = $1 OR u.id IN (SELECT g.user_id FROM patient_guardians g WHERE g.patient_id = $1))
        ORDER BY t.last_seen_at DESC
        LIMIT $2`,
      [patientId, limit],
    );
    return rows;
  }

  async disable(tokenIds: string[]): Promise<void> {
    if (tokenIds.length === 0) return;
    await this.pool.query(`UPDATE push_tokens SET disabled_at = now() WHERE id = ANY($1::uuid[]) AND disabled_at IS NULL`, [tokenIds]);
  }

  /** `sentAt` vient de l'horloge applicative : même référence que la vérification des accusés. */
  async addPendingReceipts(items: { ticketId: string; tokenId: string }[], sentAt: Date): Promise<void> {
    if (items.length === 0) return;
    await this.pool.query(
      `INSERT INTO push_receipts_pending (ticket_id, push_token_id, created_at)
       SELECT t.ticket_id, t.token_id, $3 FROM unnest($1::text[], $2::uuid[]) AS t(ticket_id, token_id)
       ON CONFLICT DO NOTHING`,
      [items.map((i) => i.ticketId), items.map((i) => i.tokenId), sentAt],
    );
  }

  /** Accusés à vérifier : envoyés depuis au moins `olderThan`. */
  async dueReceipts(olderThan: Date, limit: number): Promise<{ ticketId: string; tokenId: string; createdAt: Date }[]> {
    const { rows } = await this.pool.query<{ ticketId: string; tokenId: string; createdAt: Date }>(
      `SELECT ticket_id AS "ticketId", push_token_id AS "tokenId", created_at AS "createdAt"
         FROM push_receipts_pending WHERE created_at <= $1 ORDER BY created_at LIMIT $2`,
      [olderThan, limit],
    );
    return rows;
  }

  async deleteReceipts(ticketIds: string[]): Promise<void> {
    if (ticketIds.length === 0) return;
    await this.pool.query(`DELETE FROM push_receipts_pending WHERE ticket_id = ANY($1::text[])`, [ticketIds]);
  }
}
