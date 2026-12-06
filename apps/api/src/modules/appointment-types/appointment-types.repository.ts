import type { Pool } from 'pg';
import type { CreateAppointmentTypeRequest, UpdateAppointmentTypeRequest } from '@cura/shared';
import { BusinessRuleError, ConflictError } from '../../common/errors';
import { type Db, isConstraintViolation } from '../../infra/db/transaction';

export interface AppointmentTypeRecord {
  id: string;
  code: string;
  label: string;
  durationMinutes: number;
  colorHex: string;
  bookableOnline: boolean;
  defaultPriceCents: number;
  isActive: boolean;
  /** null = motif commun au cabinet ; sinon soin propre à ce médecin. */
  doctorId: string | null;
}

const COLUMNS = `
  id, code, label, duration_minutes AS "durationMinutes", color_hex AS "colorHex",
  bookable_online AS "bookableOnline", default_price_cents AS "defaultPriceCents", is_active AS "isActive",
  doctor_id AS "doctorId"`;

const UPDATABLE: Record<keyof UpdateAppointmentTypeRequest, string> = {
  label: 'label',
  durationMinutes: 'duration_minutes',
  colorHex: 'color_hex',
  bookableOnline: 'bookable_online',
  defaultPriceCents: 'default_price_cents',
  isActive: 'is_active',
};

export class AppointmentTypesRepository {
  constructor(private readonly pool: Pool) {}

  /** Codes déjà pris chez ce médecin (ou parmi les motifs communs) qui commencent par `prefix`. */
  async codesStartingWith(prefix: string, doctorId: string | null, db: Db = this.pool): Promise<Set<string>> {
    const { rows } = await db.query<{ code: string }>(
      `SELECT code FROM appointment_types WHERE doctor_id IS NOT DISTINCT FROM $1 AND starts_with(code, $2)`,
      [doctorId, prefix],
    );
    return new Set(rows.map((r) => r.code));
  }

  async create(
    input: Omit<CreateAppointmentTypeRequest, 'doctorId' | 'code'> & { code: string; doctorId: string | null },
    db: Db = this.pool,
  ): Promise<AppointmentTypeRecord> {
    try {
      const { rows } = await db.query<AppointmentTypeRecord>(
        `INSERT INTO appointment_types (code, label, duration_minutes, color_hex, bookable_online, default_price_cents, doctor_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING ${COLUMNS}`,
        [input.code, input.label, input.durationMinutes, input.colorHex, input.bookableOnline, input.defaultPriceCents, input.doctorId],
      );
      return rows[0]!;
    } catch (err) {
      if (isConstraintViolation(err, 'uq_appointment_types_code')) {
        throw new ConflictError('CODE_TAKEN', 'Ce code de soin existe déjà pour ce médecin');
      }
      if (isConstraintViolation(err, 'appointment_types_doctor_id_fkey')) {
        throw new BusinessRuleError('DOCTOR_NOT_FOUND', 'Le médecin indiqué n’existe pas');
      }
      throw err;
    }
  }

  async update(id: string, changes: UpdateAppointmentTypeRequest, db: Db = this.pool): Promise<AppointmentTypeRecord | null> {
    const entries = Object.entries(changes).filter(([, v]) => v !== undefined) as [keyof UpdateAppointmentTypeRequest, unknown][];
    const sets = entries.map(([key], i) => `${UPDATABLE[key]} = $${i + 2}`);
    const { rows } = await db.query<AppointmentTypeRecord>(
      `UPDATE appointment_types SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, ...entries.map(([, v]) => v)],
    );
    return rows[0] ?? null;
  }

  /**
   * Soin ACTIF portant déjà ce libellé (sans tenir compte de la casse) parmi ceux que verrait le patient :
   * - soin d'un médecin : ses soins + les motifs communs ;
   * - motif commun : tous les soins (il apparaît chez chaque médecin).
   */
  async findActiveLabelConflict(label: string, doctorId: string | null, excludeId?: string): Promise<{ id: string } | null> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM appointment_types
        WHERE is_active
          AND lower(label) = lower($1)
          AND ($2::uuid IS NULL OR doctor_id IS NULL OR doctor_id = $2::uuid)
          AND ($3::uuid IS NULL OR id <> $3::uuid)
        LIMIT 1`,
      [label.trim(), doctorId, excludeId ?? null],
    );
    return rows[0] ?? null;
  }

  /** Médecin titulaire du cabinet (il administre le cabinet, motifs communs compris). */
  async isTitular(doctorId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ titular: boolean }>(`SELECT is_titular AS titular FROM doctors WHERE id = $1`, [doctorId]);
    return rows[0]?.titular === true;
  }

  async findById(id: string, db: Db = this.pool): Promise<AppointmentTypeRecord | null> {
    const { rows } = await db.query<AppointmentTypeRecord>(`SELECT ${COLUMNS} FROM appointment_types WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  /**
   * Liste paginée (keyset) : motifs communs du cabinet d'abord, puis soins des médecins, par libellé.
   * Avec `doctorId` : les soins de ce médecin + les motifs communs au cabinet.
   */
  async list(options: {
    onlyActive: boolean;
    onlyOnline: boolean;
    doctorId?: string;
    limit: number;
    after?: readonly [number, string, string];
  }): Promise<(AppointmentTypeRecord & { sortGroup: number })[]> {
    const values: unknown[] = [options.onlyActive, options.onlyOnline, options.doctorId ?? null, options.limit + 1];
    let keyset = '';
    if (options.after) {
      values.push(...options.after);
      keyset = `AND ((doctor_id IS NOT NULL)::int, label, id) > ($5::int, $6, $7::uuid)`;
    }
    const { rows } = await this.pool.query<AppointmentTypeRecord & { sortGroup: number }>(
      `SELECT ${COLUMNS}, (doctor_id IS NOT NULL)::int AS "sortGroup" FROM appointment_types
        WHERE ($1::boolean = false OR is_active)
          AND ($2::boolean = false OR bookable_online)
          AND ($3::uuid IS NULL OR doctor_id IS NULL OR doctor_id = $3::uuid)
          ${keyset}
        ORDER BY (doctor_id IS NOT NULL)::int, label, id
        LIMIT $4`,
      values,
    );
    return rows;
  }
}
