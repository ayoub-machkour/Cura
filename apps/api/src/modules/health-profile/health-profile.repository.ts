/**
 * Profil santé : SQL uniquement. Toutes les requêtes portent sur UN dossier (patient_id) :
 * un identifiant d'élément d'un autre dossier ne trouve rien.
 */
import type { Pool } from 'pg';
import type { HealthEntryKind, HealthEntryRequest, Lifestyle } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface HealthEntryRecord {
  id: string;
  kind: HealthEntryKind;
  label: string;
  year: number | null;
  month: number | null;
  status: HealthEntryRequest['status'];
  relative: HealthEntryRequest['relative'];
  detail: string | null;
  updatedAt: Date;
}

export interface LifestyleRecord extends Lifestyle {
  updatedAt: Date;
}

export interface MeasurementRecord {
  id: string;
  measuredOn: string;
  heightCm: number | null;
  weightKg: number | null;
}

const ENTRY = `id, kind, label, year, month, status, relative, detail, updated_at AS "updatedAt"`;
// numeric → nombre JS (pg renvoie numeric en texte) ; date → 'YYYY-MM-DD' sans fuseau.
const MEASUREMENT = `id, to_char(measured_on, 'YYYY-MM-DD') AS "measuredOn",
  height_cm::float8 AS "heightCm", weight_kg::float8 AS "weightKg"`;

/** Mesures renvoyées avec le profil : de quoi tracer une courbe, sans charger des années d'historique. */
export const MEASUREMENTS_SHOWN = 50;

export class HealthProfileRepository {
  constructor(private readonly pool: Pool) {}

  /** Sérialise les ajouts sur un même dossier (limite par rubrique respectée sous concurrence). */
  async lockPatient(patientId: string, db: Db): Promise<void> {
    await db.query(`SELECT 1 FROM patients WHERE id = $1 FOR UPDATE`, [patientId]);
  }

  async listEntries(patientId: string, db: Db = this.pool): Promise<HealthEntryRecord[]> {
    const { rows } = await db.query<HealthEntryRecord>(
      `SELECT ${ENTRY} FROM health_entries WHERE patient_id = $1 ORDER BY kind, created_at, id`,
      [patientId],
    );
    return rows;
  }

  async countEntries(patientId: string, kind: HealthEntryKind, db: Db): Promise<number> {
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM health_entries WHERE patient_id = $1 AND kind = $2`, [
      patientId,
      kind,
    ]);
    return rows[0]!.n;
  }

  async findEntry(patientId: string, entryId: string, db: Db, forUpdate = false): Promise<HealthEntryRecord | null> {
    const { rows } = await db.query<HealthEntryRecord>(
      `SELECT ${ENTRY} FROM health_entries WHERE patient_id = $1 AND id = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [patientId, entryId],
    );
    return rows[0] ?? null;
  }

  async insertEntry(patientId: string, e: HealthEntryRequest, actorUserId: string, db: Db): Promise<HealthEntryRecord> {
    const { rows } = await db.query<HealthEntryRecord>(
      `INSERT INTO health_entries (patient_id, kind, label, year, month, status, relative, detail, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
       RETURNING ${ENTRY}`,
      [patientId, e.kind, e.label, e.year, e.month, e.status, e.relative, e.detail, actorUserId],
    );
    return rows[0]!;
  }

  /** La sorte d'un élément ne change pas (une allergie ne devient pas un vaccin) : supprimer puis ajouter. */
  async updateEntry(patientId: string, entryId: string, e: HealthEntryRequest, actorUserId: string, db: Db): Promise<HealthEntryRecord | null> {
    const { rows } = await db.query<HealthEntryRecord>(
      `UPDATE health_entries
          SET label = $3, year = $4, month = $5, status = $6, relative = $7, detail = $8, updated_by = $9, updated_at = now()
        WHERE patient_id = $1 AND id = $2
        RETURNING ${ENTRY}`,
      [patientId, entryId, e.label, e.year, e.month, e.status, e.relative, e.detail, actorUserId],
    );
    return rows[0] ?? null;
  }

  async deleteEntry(patientId: string, entryId: string, db: Db): Promise<HealthEntryKind | null> {
    const { rows } = await db.query<{ kind: HealthEntryKind }>(`DELETE FROM health_entries WHERE patient_id = $1 AND id = $2 RETURNING kind`, [
      patientId,
      entryId,
    ]);
    return rows[0]?.kind ?? null;
  }

  async findLifestyle(patientId: string, db: Db = this.pool, forUpdate = false): Promise<LifestyleRecord | null> {
    const { rows } = await db.query<LifestyleRecord>(
      `SELECT tobacco, alcohol, activity, updated_at AS "updatedAt" FROM patient_lifestyle WHERE patient_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [patientId],
    );
    return rows[0] ?? null;
  }

  async upsertLifestyle(patientId: string, l: Lifestyle, actorUserId: string, db: Db): Promise<LifestyleRecord> {
    const { rows } = await db.query<LifestyleRecord>(
      `INSERT INTO patient_lifestyle (patient_id, tobacco, alcohol, activity, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (patient_id) DO UPDATE SET
         tobacco = EXCLUDED.tobacco, alcohol = EXCLUDED.alcohol, activity = EXCLUDED.activity,
         updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING tobacco, alcohol, activity, updated_at AS "updatedAt"`,
      [patientId, l.tobacco, l.alcohol, l.activity, actorUserId],
    );
    return rows[0]!;
  }

  async listMeasurements(patientId: string, db: Db = this.pool): Promise<MeasurementRecord[]> {
    const { rows } = await db.query<MeasurementRecord>(
      `SELECT ${MEASUREMENT} FROM patient_measurements WHERE patient_id = $1
        ORDER BY measured_on DESC, created_at DESC LIMIT ${MEASUREMENTS_SHOWN}`,
      [patientId],
    );
    return rows;
  }

  async insertMeasurement(
    patientId: string,
    m: { measuredOn: string; heightCm: number | null; weightKg: number | null },
    actorUserId: string,
    db: Db,
  ): Promise<MeasurementRecord> {
    const { rows } = await db.query<MeasurementRecord>(
      `INSERT INTO patient_measurements (patient_id, measured_on, height_cm, weight_kg, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${MEASUREMENT}`,
      [patientId, m.measuredOn, m.heightCm, m.weightKg, actorUserId],
    );
    return rows[0]!;
  }

  async deleteMeasurement(patientId: string, measurementId: string, db: Db): Promise<boolean> {
    const { rowCount } = await db.query(`DELETE FROM patient_measurements WHERE patient_id = $1 AND id = $2`, [patientId, measurementId]);
    return (rowCount ?? 0) > 0;
  }

  /**
   * Fusion de dossiers : éléments et mesures rejoignent le dossier conservé (rien n'est perdu) ;
   * habitudes de vie : celles du dossier conservé priment, champ par champ, complétées par l'autre.
   * Retourne true si quelque chose a été rattaché.
   */
  async mergeInto(source: string, target: string, actorUserId: string, db: Db): Promise<boolean> {
    const entries = await db.query(`UPDATE health_entries SET patient_id = $2 WHERE patient_id = $1`, [source, target]);
    const measurements = await db.query(`UPDATE patient_measurements SET patient_id = $2 WHERE patient_id = $1`, [source, target]);
    const { rowCount: lifestyle } = await db.query(
      `WITH src AS (DELETE FROM patient_lifestyle WHERE patient_id = $1 RETURNING tobacco, alcohol, activity)
       INSERT INTO patient_lifestyle (patient_id, tobacco, alcohol, activity, updated_by, updated_at)
       SELECT $2, tobacco, alcohol, activity, $3, now() FROM src
       ON CONFLICT (patient_id) DO UPDATE SET
         tobacco = coalesce(patient_lifestyle.tobacco, EXCLUDED.tobacco),
         alcohol = coalesce(patient_lifestyle.alcohol, EXCLUDED.alcohol),
         activity = coalesce(patient_lifestyle.activity, EXCLUDED.activity),
         updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [source, target, actorUserId],
    );
    return (entries.rowCount ?? 0) + (measurements.rowCount ?? 0) + (lifestyle ?? 0) > 0;
  }
}
