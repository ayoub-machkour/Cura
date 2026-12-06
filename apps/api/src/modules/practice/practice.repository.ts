import type { Pool } from 'pg';
import type { Db } from '../../infra/db/transaction';

export interface PracticeRow {
  name: string | null;
  installedAt: Date | null;
  setupCodeHash: string | null;
  /** Installation antérieure à l'assistant (compte créé en ligne de commande) : vaut installation. */
  hasStaff: boolean;
}

export class PracticeRepository {
  constructor(private readonly pool: Pool) {}

  /** Ligne du cabinet ; `lock` la verrouille pour la durée de la transaction (une seule installation). */
  async get(db: Db = this.pool, opts: { lock?: boolean } = {}): Promise<PracticeRow> {
    const { rows } = await db.query<PracticeRow>(
      `SELECT name, installed_at AS "installedAt", setup_code_hash AS "setupCodeHash",
              EXISTS (SELECT 1 FROM users WHERE role IN ('admin', 'doctor')) AS "hasStaff"
         FROM practice ${opts.lock ? 'FOR UPDATE' : ''}`,
    );
    return rows[0]!;
  }

  async setSetupCodeHash(hash: string): Promise<void> {
    await this.pool.query(`UPDATE practice SET setup_code_hash = $1 WHERE installed_at IS NULL`, [hash]);
  }

  async markInstalled(name: string, db: Db): Promise<void> {
    await db.query(`UPDATE practice SET name = $1, installed_at = now(), setup_code_hash = NULL`, [name]);
  }

  async rename(name: string): Promise<void> {
    await this.pool.query(`UPDATE practice SET name = $1`, [name]);
  }

  /** Adresse du cabinet saisie à l'installation : fiche publique du médecin titulaire. */
  async saveCabinet(doctorId: string, cabinet: { address: string | null; city: string | null; phone: string | null }, db: Db): Promise<void> {
    await db.query(
      `INSERT INTO doctor_profiles (doctor_id, cabinet_address, cabinet_city, cabinet_phone) VALUES ($1, $2, $3, $4)
       ON CONFLICT (doctor_id) DO UPDATE SET cabinet_address = $2, cabinet_city = $3, cabinet_phone = $4`,
      [doctorId, cabinet.address, cabinet.city, cabinet.phone],
    );
  }
}
