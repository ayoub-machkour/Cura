/**
 * Encaissement : SQL uniquement. Le montant payé et l'état d'une note sont tenus par la base
 * (déclencheur sur les paiements) ; ici on ne fait que lire et insérer.
 */
import type { Pool } from 'pg';
import type { PaymentMethod } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';
import { escapeLike } from '../patients/patients.repository';

export type InvoiceStatusValue = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'void';

export interface InvoiceRecord {
  id: string;
  number: string;
  patientId: string;
  patientFirstName: string;
  patientLastName: string;
  doctorId: string;
  doctorName: string;
  appointmentId: string | null;
  appointmentStartsAt: Date | null;
  status: InvoiceStatusValue;
  currency: string;
  totalCents: number;
  paidCents: number;
  note: string | null;
  issuedAt: Date;
  createdBy: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
}

export interface InvoiceItemRecord {
  invoiceId: string;
  label: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface PaymentRecord {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceDoctorId: string;
  patientId: string;
  patientFirstName: string;
  patientLastName: string;
  amountCents: number;
  method: PaymentMethod | 'insurance';
  paidAt: Date;
  receivedById: string | null;
  receivedBy: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  cancelledBy: string | null;
}

export interface VisitToBillRecord {
  appointmentId: string;
  patientId: string;
  patientFirstName: string;
  patientLastName: string;
  startsAt: Date;
  status: 'checked_in' | 'in_consultation' | 'completed';
  appointmentTypeId: string;
  typeLabel: string;
  priceCents: number;
}

/** Nom d'un membre du personnel : celui du médecin s'il en est un, sinon celui du compte. */
const staffName = (u: string, d: string) =>
  `COALESCE(NULLIF(concat_ws(' ', ${d}.first_name, ${d}.last_name), ''), NULLIF(concat_ws(' ', ${u}.first_name, ${u}.last_name), ''))`;

const INVOICE_COLUMNS = `i.id, i.number, i.patient_id AS "patientId", p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
  i.doctor_id AS "doctorId", concat_ws(' ', d.first_name, d.last_name) AS "doctorName",
  i.appointment_id AS "appointmentId", a.starts_at AS "appointmentStartsAt", i.status, i.currency,
  i.total_cents::int AS "totalCents", i.paid_cents::int AS "paidCents", i.note, i.issued_at AS "issuedAt",
  ${staffName('cu', 'cd')} AS "createdBy", i.voided_at AS "voidedAt", i.void_reason AS "voidReason"`;
const INVOICE_FROM = `invoices i
  JOIN patients p ON p.id = i.patient_id
  JOIN doctors d ON d.id = i.doctor_id
  LEFT JOIN appointments a ON a.id = i.appointment_id
  LEFT JOIN users cu ON cu.id = i.created_by LEFT JOIN doctors cd ON cd.id = cu.doctor_id`;

const PAYMENT_COLUMNS = `pm.id, pm.invoice_id AS "invoiceId", i.number AS "invoiceNumber", i.doctor_id AS "invoiceDoctorId",
  i.patient_id AS "patientId", p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
  pm.amount_cents::int AS "amountCents", pm.method, pm.paid_at AS "paidAt", pm.received_by AS "receivedById",
  ${staffName('ru', 'rd')} AS "receivedBy", pm.cancelled_at AS "cancelledAt", pm.cancel_reason AS "cancelReason",
  ${staffName('xu', 'xd')} AS "cancelledBy"`;
const PAYMENT_FROM = `payments pm
  JOIN invoices i ON i.id = pm.invoice_id
  JOIN patients p ON p.id = i.patient_id
  LEFT JOIN users ru ON ru.id = pm.received_by LEFT JOIN doctors rd ON rd.id = ru.doctor_id
  LEFT JOIN users xu ON xu.id = pm.cancelled_by LEFT JOIN doctors xd ON xd.id = xu.doctor_id`;

/** Bornes [début, fin[ d'un jour local du médecin, en instants. */
const LOCAL_DAY = `(SELECT ($2::date)::timestamp AT TIME ZONE timezone AS start_at,
                           ($2::date + 1)::timestamp AT TIME ZONE timezone AS end_at FROM doctors WHERE id = $1)`;

export class BillingRepository {
  constructor(private readonly pool: Pool) {}

  async doctor(doctorId: string, db: Db = this.pool): Promise<{ timezone: string; isActive: boolean } | null> {
    const { rows } = await db.query<{ timezone: string; isActive: boolean }>(
      `SELECT timezone, is_active AS "isActive" FROM doctors WHERE id = $1`,
      [doctorId],
    );
    return rows[0] ?? null;
  }

  async patientExists(patientId: string, db: Db = this.pool): Promise<boolean> {
    const { rowCount } = await db.query(`SELECT 1 FROM patients WHERE id = $1 AND deleted_at IS NULL`, [patientId]);
    return (rowCount ?? 0) > 0;
  }

  /** Visite à encaisser, verrouillée le temps de la transaction. */
  async lockAppointment(
    appointmentId: string,
    db: Db,
  ): Promise<{ patientId: string; doctorId: string; status: string; appointmentTypeId: string } | null> {
    const { rows } = await db.query<{ patientId: string; doctorId: string; status: string; appointmentTypeId: string }>(
      `SELECT patient_id AS "patientId", doctor_id AS "doctorId", status, appointment_type_id AS "appointmentTypeId"
         FROM appointments WHERE id = $1 FOR UPDATE`,
      [appointmentId],
    );
    return rows[0] ?? null;
  }

  async activeInvoiceFor(appointmentId: string, db: Db): Promise<string | null> {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM invoices WHERE appointment_id = $1 AND status <> 'void'`, [appointmentId]);
    return rows[0]?.id ?? null;
  }

  /** Codes d'acte des soins du catalogue, par id. */
  async careCodes(ids: string[], db: Db): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const { rows } = await db.query<{ id: string; code: string }>(`SELECT id, code FROM appointment_types WHERE id = ANY($1::uuid[])`, [ids]);
    return new Map(rows.map((r) => [r.id, r.code]));
  }

  /** Numéro suivant de l'année : 2030-000001, 2030-000002… (verrou de ligne : jamais deux fois le même). */
  async nextNumber(year: number, db: Db): Promise<string> {
    const { rows } = await db.query<{ n: number }>(
      `INSERT INTO invoice_counters (year, last_value) VALUES ($1, 1)
       ON CONFLICT (year) DO UPDATE SET last_value = invoice_counters.last_value + 1
       RETURNING last_value AS n`,
      [year],
    );
    return `${year}-${String(rows[0]!.n).padStart(6, '0')}`;
  }

  /**
   * Note émise d'un coup : insérée en brouillon (seul état où l'on peut ajouter des lignes), puis
   * émise avec son numéro. Gratuite : réglée d'emblée.
   */
  async insertInvoice(
    inv: {
      patientId: string;
      doctorId: string;
      appointmentId: string | null;
      currency: string;
      number: string;
      note: string | null;
      createdBy: string;
      issuedAt: Date;
      items: { actCode: string; label: string; quantity: number; unitPriceCents: number }[];
    },
    db: Db,
  ): Promise<string> {
    const total = inv.items.reduce((s, i) => s + i.quantity * i.unitPriceCents, 0);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO invoices (patient_id, doctor_id, appointment_id, currency, total_cents, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [inv.patientId, inv.doctorId, inv.appointmentId, inv.currency, total, inv.note, inv.createdBy],
    );
    const id = rows[0]!.id;
    for (const item of inv.items) {
      await db.query(
        `INSERT INTO invoice_items (invoice_id, act_code, label, quantity, unit_price_cents) VALUES ($1, $2, $3, $4, $5)`,
        [id, item.actCode, item.label, item.quantity, item.unitPriceCents],
      );
    }
    await db.query(`UPDATE invoices SET status = $2, number = $3, issued_at = $4 WHERE id = $1`, [
      id,
      total === 0 ? 'paid' : 'issued',
      inv.number,
      inv.issuedAt,
    ]);
    return id;
  }

  async insertPayment(
    p: { invoiceId: string; amountCents: number; method: PaymentMethod; paidAt: Date; receivedBy: string },
    db: Db,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO payments (invoice_id, amount_cents, method, paid_at, received_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [p.invoiceId, p.amountCents, p.method, p.paidAt, p.receivedBy],
    );
    return rows[0]!.id;
  }

  async cancelPayment(paymentId: string, reason: string, by: string, at: Date, db: Db): Promise<void> {
    await db.query(`UPDATE payments SET cancelled_at = $4, cancel_reason = $2, cancelled_by = $3 WHERE id = $1`, [paymentId, reason, by, at]);
  }

  async voidInvoice(invoiceId: string, reason: string, by: string, at: Date, db: Db): Promise<void> {
    await db.query(`UPDATE invoices SET status = 'void', voided_at = $4, void_reason = $2, voided_by = $3 WHERE id = $1`, [
      invoiceId,
      reason,
      by,
      at,
    ]);
  }

  /** Une note d'un dossier ; `lock` : verrouillée pour un paiement ou une annulation. */
  async findInvoice(patientId: string, invoiceId: string, db: Db = this.pool, lock = false): Promise<InvoiceRecord | null> {
    if (lock) await db.query(`SELECT 1 FROM invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
    const { rows } = await db.query<InvoiceRecord>(
      `SELECT ${INVOICE_COLUMNS} FROM ${INVOICE_FROM} WHERE i.id = $1 AND i.patient_id = $2 AND i.status <> 'draft'`,
      [invoiceId, patientId],
    );
    return rows[0] ?? null;
  }

  async findPayment(invoiceId: string, paymentId: string, db: Db): Promise<PaymentRecord | null> {
    const { rows } = await db.query<PaymentRecord>(
      `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_FROM} WHERE pm.id = $1 AND pm.invoice_id = $2 FOR UPDATE OF pm`,
      [paymentId, invoiceId],
    );
    return rows[0] ?? null;
  }

  /** Notes d'un dossier, plus récentes d'abord ; `doctorId` : celles d'un seul médecin. */
  async listForPatient(
    patientId: string,
    opts: { doctorId: string | null; limit: number; after?: { issuedAt: string; id: string } },
  ): Promise<InvoiceRecord[]> {
    const params: unknown[] = [patientId, opts.limit + 1];
    let where = `i.patient_id = $1 AND i.status <> 'draft'`;
    if (opts.doctorId) {
      params.push(opts.doctorId);
      where += ` AND i.doctor_id = $${params.length}`;
    }
    if (opts.after) {
      params.push(opts.after.issuedAt, opts.after.id);
      where += ` AND (i.issued_at, i.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    const { rows } = await this.pool.query<InvoiceRecord>(
      `SELECT ${INVOICE_COLUMNS} FROM ${INVOICE_FROM} WHERE ${where} ORDER BY i.issued_at DESC, i.id DESC LIMIT $2`,
      params,
    );
    return rows;
  }

  /** Restes à payer d'un médecin, plus anciens d'abord. */
  /** Restes à payer, la note la plus récente d'abord (le dernier patient vu en haut). */
  async outstanding(
    doctorId: string,
    opts: { limit: number; after?: { issuedAt: string; id: string }; search?: string },
  ): Promise<InvoiceRecord[]> {
    const params: unknown[] = [doctorId, opts.limit + 1];
    let where = `i.doctor_id = $1 AND i.status IN ('issued', 'partially_paid')`;
    if (opts.after) {
      params.push(opts.after.issuedAt, opts.after.id);
      where += ` AND (i.issued_at, i.id) < ($3::timestamptz, $4::uuid)`;
    }
    if (opts.search) {
      params.push(`%${escapeLike(opts.search.toLowerCase())}%`);
      const n = `$${params.length}`;
      where += ` AND (lower(p.last_name || ' ' || p.first_name) LIKE ${n} OR lower(p.first_name || ' ' || p.last_name) LIKE ${n}
                      OR lower(i.number) LIKE ${n})`;
    }
    const { rows } = await this.pool.query<InvoiceRecord>(
      `SELECT ${INVOICE_COLUMNS} FROM ${INVOICE_FROM} WHERE ${where} ORDER BY i.issued_at DESC, i.id DESC LIMIT $2`,
      params,
    );
    return rows;
  }

  /** Notes émises ce jour (annulées comprises), la plus récente d'abord. */
  async invoicesOfDay(doctorId: string, date: string): Promise<InvoiceRecord[]> {
    const { rows } = await this.pool.query<InvoiceRecord>(
      `SELECT ${INVOICE_COLUMNS} FROM ${INVOICE_FROM}, ${LOCAL_DAY} day
        WHERE i.doctor_id = $1 AND i.status <> 'draft' AND i.issued_at >= day.start_at AND i.issued_at < day.end_at
        ORDER BY i.issued_at DESC, i.id DESC
        LIMIT 500`,
      [doctorId, date],
    );
    return rows;
  }

  async items(invoiceIds: string[], db: Db = this.pool): Promise<InvoiceItemRecord[]> {
    if (invoiceIds.length === 0) return [];
    const { rows } = await db.query<InvoiceItemRecord>(
      `SELECT invoice_id AS "invoiceId", label, quantity, unit_price_cents::int AS "unitPriceCents", line_total_cents::int AS "lineTotalCents"
         FROM invoice_items WHERE invoice_id = ANY($1::uuid[]) ORDER BY invoice_id, id`,
      [invoiceIds],
    );
    return rows;
  }

  async payments(invoiceIds: string[], db: Db = this.pool): Promise<PaymentRecord[]> {
    if (invoiceIds.length === 0) return [];
    const { rows } = await db.query<PaymentRecord>(
      `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_FROM} WHERE pm.invoice_id = ANY($1::uuid[]) ORDER BY pm.paid_at, pm.id`,
      [invoiceIds],
    );
    return rows;
  }

  /** Visites du jour (patient arrivé, en consultation ou vu) sans note active. */
  async toBill(doctorId: string, date: string): Promise<VisitToBillRecord[]> {
    const { rows } = await this.pool.query<VisitToBillRecord>(
      `SELECT a.id AS "appointmentId", a.patient_id AS "patientId", p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
              a.starts_at AS "startsAt", a.status, a.appointment_type_id AS "appointmentTypeId", t.label AS "typeLabel",
              t.default_price_cents::int AS "priceCents"
         FROM appointments a, ${LOCAL_DAY} day, patients p, appointment_types t
        WHERE a.doctor_id = $1 AND p.id = a.patient_id AND t.id = a.appointment_type_id
          AND a.status IN ('checked_in', 'in_consultation', 'completed')
          AND a.starts_at >= day.start_at AND a.starts_at < day.end_at
          AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.appointment_id = a.id AND i.status <> 'void')
        ORDER BY a.starts_at, a.id`,
      [doctorId, date],
    );
    return rows;
  }

  /** Paiements reçus ce jour pour ce médecin (annulés compris, pour la trace). */
  async paymentsOfDay(doctorId: string, date: string): Promise<PaymentRecord[]> {
    const { rows } = await this.pool.query<PaymentRecord>(
      `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_FROM}, ${LOCAL_DAY} day
        WHERE i.doctor_id = $1 AND pm.paid_at >= day.start_at AND pm.paid_at < day.end_at
        ORDER BY pm.paid_at, pm.id`,
      [doctorId, date],
    );
    return rows;
  }

  /** Notes émises ce jour (hors annulées). */
  async billedOfDay(doctorId: string, date: string): Promise<{ count: number; totalCents: number; dueCents: number; free: number }> {
    const { rows } = await this.pool.query<{ count: number; totalCents: number; dueCents: number; free: number }>(
      `SELECT count(*)::int AS count, COALESCE(sum(i.total_cents), 0)::int AS "totalCents",
              COALESCE(sum(i.total_cents - i.paid_cents), 0)::int AS "dueCents",
              count(*) FILTER (WHERE i.total_cents = 0)::int AS free
         FROM invoices i, ${LOCAL_DAY} day
        WHERE i.doctor_id = $1 AND i.status NOT IN ('draft', 'void') AND i.issued_at >= day.start_at AND i.issued_at < day.end_at`,
      [doctorId, date],
    );
    return rows[0]!;
  }

  /** Fusion de dossiers : les notes suivent le dossier conservé. */
  async mergeInto(source: string, target: string, db: Db): Promise<number> {
    const { rowCount } = await db.query(`UPDATE invoices SET patient_id = $2 WHERE patient_id = $1`, [source, target]);
    return rowCount ?? 0;
  }
}
