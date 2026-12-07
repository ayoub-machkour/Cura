import type { Pool } from 'pg';
import type { DocumentCategory, MedicalDocumentKind, NotificationKindValue } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface NewNotification {
  audience: 'cabinet' | 'patient';
  kind: NotificationKindValue;
  doctorId: string | null;
  patientId: string;
  appointmentId: string | null;
  appointmentTypeId: string | null;
  startsAt: string | null;
  documentId?: string | null;
  documentCategory?: DocumentCategory | null;
  medicalDocumentId?: string | null;
  consultationId?: string | null;
  invoiceId?: string | null;
  paymentId?: string | null;
  sourceEventId: string;
}

export interface NotificationRow {
  id: string;
  kind: NotificationKindValue;
  createdAt: Date;
  read: boolean;
  patientId: string;
  patientFirstName: string;
  patientLastName: string;
  doctorId: string | null;
  appointmentId: string | null;
  appointmentTypeId: string | null;
  startsAt: Date | null;
  documentId: string | null;
  documentCategory: DocumentCategory | null;
  medicalDocumentId: string | null;
  medicalDocumentKind: MedicalDocumentKind | null;
  consultationId: string | null;
  invoiceId: string | null;
  invoiceActs: string[] | null;
  invoiceTotalCents: number | null;
  paymentCents: number | null;
  remainingCents: number | null;
}

/**
 * Ce qu'un utilisateur voit : tout le cabinet, ou les dossiers qu'il gère (patient).
 * Au cabinet, les notifications de documents (donnée de santé) sont réservées aux soignants.
 */
export type NotificationScope = { audience: 'cabinet'; clinician: boolean } | { audience: 'patient'; patientIds: readonly string[] };

function where(scope: NotificationScope, values: unknown[]): string {
  // Actes déclarés : pour l'accueil qui encaisse ; le médecin les a déclarés lui-même.
  if (scope.audience === 'cabinet')
    return scope.clinician ? `n.audience = 'cabinet' AND n.kind <> 'acts_declared'` : `n.audience = 'cabinet' AND n.document_id IS NULL`;
  values.push(scope.patientIds);
  return `n.audience = 'patient' AND n.patient_id = ANY($${values.length}::uuid[])`;
}

/** Lue : avant la borne « tout lu » de l'utilisateur, ou marquée une à une. */
const READ = `(n.id <= u.notifications_read_through OR EXISTS (
  SELECT 1 FROM notification_reads r WHERE r.user_id = u.id AND r.notification_id = n.id))`;

export class NotificationsRepository {
  constructor(private readonly pool: Pool) {}

  /** Même transaction que l'action : idempotent si l'événement est rejoué. */
  async insert(n: NewNotification, db: Db): Promise<void> {
    await db.query(
      `INSERT INTO notifications (audience, kind, doctor_id, patient_id, appointment_id, appointment_type_id, starts_at,
                                  document_id, document_category, medical_document_id, consultation_id, invoice_id, payment_id,
                                  source_event_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT ON CONSTRAINT uq_notifications_event DO NOTHING`,
      [
        n.audience,
        n.kind,
        n.doctorId,
        n.patientId,
        n.appointmentId,
        n.appointmentTypeId,
        n.startsAt,
        n.documentId ?? null,
        n.documentCategory ?? null,
        n.medicalDocumentId ?? null,
        n.consultationId ?? null,
        n.invoiceId ?? null,
        n.paymentId ?? null,
        n.sourceEventId,
      ],
    );
  }

  /** Événement « nouvelle notification » (temps réel), source de la notification enregistrée avec lui. */
  async insertNoticeEvent(
    data: { audience: 'cabinet' | 'patient'; kind: NotificationKindValue; patientId: string; doctorId: string | null; actorId?: string | null },
    db: Db,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('notice', $1, 'notice.created', $2) RETURNING id::text AS id`,
      [data.patientId, JSON.stringify(data)],
    );
    return rows[0]!.id;
  }

  /** Prénom du patient et nom du médecin, pour le texte d'une notification sur le téléphone. */
  async noticeNames(patientId: string, doctorId: string): Promise<{ patientFirstName: string; doctorLastName: string } | null> {
    const { rows } = await this.pool.query<{ patientFirstName: string; doctorLastName: string }>(
      `SELECT p.first_name AS "patientFirstName", d.last_name AS "doctorLastName"
         FROM patients p, doctors d WHERE p.id = $1 AND d.id = $2`,
      [patientId, doctorId],
    );
    return rows[0] ?? null;
  }

  /** Plus récentes d'abord (keyset sur id). */
  async list(userId: string, scope: NotificationScope, params: { limit: number; before?: string; unreadOnly?: boolean }): Promise<NotificationRow[]> {
    const values: unknown[] = [userId, params.limit + 1];
    const conditions = [where(scope, values)];
    if (params.before) {
      values.push(params.before);
      conditions.push(`n.id < $${values.length}::bigint`);
    }
    if (params.unreadOnly) conditions.push(`NOT ${READ}`);
    const { rows } = await this.pool.query<NotificationRow>(
      `SELECT n.id::text AS id, n.kind, n.created_at AS "createdAt", ${READ} AS read,
              n.patient_id AS "patientId", p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
              n.doctor_id AS "doctorId", n.appointment_id AS "appointmentId",
              n.appointment_type_id AS "appointmentTypeId", n.starts_at AS "startsAt",
              n.document_id AS "documentId", n.document_category AS "documentCategory",
              n.medical_document_id AS "medicalDocumentId", md.kind AS "medicalDocumentKind", n.consultation_id AS "consultationId",
              n.invoice_id AS "invoiceId", inv.total_cents::int AS "invoiceTotalCents",
              (SELECT array_agg(ii.label::text ORDER BY ii.id) FROM invoice_items ii WHERE ii.invoice_id = n.invoice_id) AS "invoiceActs",
              pay.amount_cents::int AS "paymentCents",
              -- Reste à régler juste après CE paiement (ce que le patient a lu sur son téléphone).
              CASE WHEN pay.id IS NOT NULL THEN (inv.total_cents - (
                SELECT COALESCE(sum(p2.amount_cents), 0) FROM payments p2
                 WHERE p2.invoice_id = pay.invoice_id AND p2.cancelled_at IS NULL AND (p2.paid_at, p2.id) <= (pay.paid_at, pay.id)))::int
              END AS "remainingCents"
         FROM notifications n
         JOIN users u ON u.id = $1
         JOIN patients p ON p.id = n.patient_id
         LEFT JOIN medical_documents md ON md.id = n.medical_document_id
         LEFT JOIN invoices inv ON inv.id = n.invoice_id
         LEFT JOIN payments pay ON pay.id = n.payment_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY n.id DESC
        LIMIT $2`,
      values,
    );
    return rows;
  }

  /** Plafonné : au-delà, l'interface affiche « 99+ ». */
  async unreadCount(userId: string, scope: NotificationScope, cap = 100): Promise<number> {
    const values: unknown[] = [userId, cap];
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM (
         SELECT 1 FROM notifications n JOIN users u ON u.id = $1
          WHERE ${where(scope, values)} AND NOT ${READ}
          LIMIT $2) t`,
      values,
    );
    return rows[0]!.n;
  }

  /** Marque lue si elle est dans le périmètre (idempotent) ; false si hors périmètre (→ 404). */
  async markRead(userId: string, scope: NotificationScope, id: string): Promise<boolean> {
    const values: unknown[] = [userId, id];
    const { rows } = await this.pool.query<{ n: number }>(
      `WITH target AS (SELECT n.id FROM notifications n WHERE n.id = $2::bigint AND ${where(scope, values)}),
            marked AS (INSERT INTO notification_reads (user_id, notification_id) SELECT $1, id FROM target ON CONFLICT DO NOTHING)
       SELECT count(*)::int AS n FROM target`,
      values,
    );
    return rows[0]!.n > 0;
  }

  /** « Tout marquer comme lu » : avance la borne jusqu'à la dernière notification visible. */
  async markAllRead(userId: string, scope: NotificationScope): Promise<void> {
    const values: unknown[] = [userId];
    await this.pool.query(
      `UPDATE users u SET notifications_read_through = GREATEST(u.notifications_read_through, coalesce(
         (SELECT max(n.id) FROM notifications n WHERE ${where(scope, values)}), 0))
        WHERE u.id = $1`,
      values,
    );
    await this.pool.query(`DELETE FROM notification_reads r USING users u WHERE r.user_id = $1 AND u.id = $1 AND r.notification_id <= u.notifications_read_through`, [userId]);
  }
}
