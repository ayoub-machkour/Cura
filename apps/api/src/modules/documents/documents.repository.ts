/**
 * Documents : SQL uniquement. Toutes les requêtes portent sur UN dossier (patient_id) :
 * l'identifiant d'un document d'un autre dossier ne trouve rien.
 */
import type { Pool } from 'pg';
import type { DocumentCategory, DocumentMimeType, Role, UpdateDocumentRequest } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';

export interface DocumentRecord {
  id: string;
  patientId: string;
  category: DocumentCategory;
  title: string;
  fileName: string;
  mimeType: DocumentMimeType;
  sizeBytes: number;
  documentDate: string | null;
  uploadedByRole: Role;
  consultationId: string | null;
  storageKey: string;
  createdAt: Date;
}

export interface NewDocument {
  id: string;
  patientId: string;
  category: DocumentCategory;
  title: string;
  fileName: string;
  mimeType: DocumentMimeType;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  documentDate: string | null;
  uploadedBy: string;
  uploadedByRole: Role;
  consultationId: string | null;
}

const COLUMNS = `id, patient_id AS "patientId", category, title, file_name AS "fileName", mime_type AS "mimeType",
  size_bytes::int AS "sizeBytes", to_char(document_date, 'YYYY-MM-DD') AS "documentDate",
  uploaded_by_role AS "uploadedByRole", consultation_id AS "consultationId", storage_key AS "storageKey", created_at AS "createdAt"`;

export class DocumentsRepository {
  constructor(private readonly pool: Pool) {}

  /** Sérialise les dépôts sur un même dossier : deux envois simultanés ne dépassent pas le quota. */
  async lockPatient(patientId: string, db: Db): Promise<void> {
    await db.query(`SELECT 1 FROM patients WHERE id = $1 FOR UPDATE`, [patientId]);
  }

  async usedBytes(patientId: string, db: Db = this.pool): Promise<number> {
    const { rows } = await db.query<{ used: string }>(
      `SELECT coalesce(sum(size_bytes), 0)::text AS used FROM patient_documents WHERE patient_id = $1`,
      [patientId],
    );
    return Number(rows[0]!.used);
  }

  /** Plus récents d'abord ; keyset sur (created_at, id). */
  async list(
    patientId: string,
    opts: { limit: number; category?: DocumentCategory; after?: { createdAt: string; id: string } },
  ): Promise<DocumentRecord[]> {
    const params: unknown[] = [patientId, opts.limit + 1];
    let where = 'patient_id = $1';
    if (opts.category) {
      params.push(opts.category);
      where += ` AND category = $${params.length}`;
    }
    if (opts.after) {
      params.push(opts.after.createdAt, opts.after.id);
      where += ` AND (created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
    }
    const { rows } = await this.pool.query<DocumentRecord>(
      `SELECT ${COLUMNS} FROM patient_documents WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $2`,
      params,
    );
    return rows;
  }

  /** Documents rattachés à des comptes rendus (suivi des consultations), plus anciens d'abord. */
  async listForConsultations(patientId: string, consultationIds: string[]): Promise<DocumentRecord[]> {
    if (consultationIds.length === 0) return [];
    const { rows } = await this.pool.query<DocumentRecord>(
      `SELECT ${COLUMNS} FROM patient_documents WHERE patient_id = $1 AND consultation_id = ANY($2::uuid[]) ORDER BY created_at, id`,
      [patientId, consultationIds],
    );
    return rows;
  }

  async consultationExists(patientId: string, consultationId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(`SELECT 1 FROM consultations WHERE id = $1 AND patient_id = $2`, [consultationId, patientId]);
    return (rowCount ?? 0) > 0;
  }

  async find(patientId: string, documentId: string, db: Db = this.pool, forUpdate = false): Promise<DocumentRecord | null> {
    const { rows } = await db.query<DocumentRecord>(
      `SELECT ${COLUMNS} FROM patient_documents WHERE patient_id = $1 AND id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
      [patientId, documentId],
    );
    return rows[0] ?? null;
  }

  async insert(doc: NewDocument, db: Db): Promise<DocumentRecord> {
    const { rows } = await db.query<DocumentRecord>(
      `INSERT INTO patient_documents (id, patient_id, category, title, file_name, mime_type, size_bytes, sha256, storage_key,
                                      document_date, uploaded_by, uploaded_by_role, consultation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING ${COLUMNS}`,
      [
        doc.id,
        doc.patientId,
        doc.category,
        doc.title,
        doc.fileName,
        doc.mimeType,
        doc.sizeBytes,
        doc.sha256,
        doc.storageKey,
        doc.documentDate,
        doc.uploadedBy,
        doc.uploadedByRole,
        doc.consultationId,
      ],
    );
    return rows[0]!;
  }

  async update(patientId: string, documentId: string, input: UpdateDocumentRequest, db: Db): Promise<DocumentRecord | null> {
    const { rows } = await db.query<DocumentRecord>(
      `UPDATE patient_documents SET category = $3, title = $4, document_date = $5, updated_at = now()
       WHERE patient_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [patientId, documentId, input.category, input.title, input.documentDate],
    );
    return rows[0] ?? null;
  }

  /** Retire tous les documents envoyés par un compte (blocage pour abus). Renvoie les fichiers à effacer. */
  async deleteUploadedBy(userId: string, db: Db): Promise<{ storageKey: string; patientId: string }[]> {
    const { rows } = await db.query<{ storageKey: string; patientId: string }>(
      `DELETE FROM patient_documents WHERE uploaded_by = $1 AND uploaded_by_role = 'patient'
       RETURNING storage_key AS "storageKey", patient_id AS "patientId"`,
      [userId],
    );
    return rows;
  }

  async delete(patientId: string, documentId: string, db: Db): Promise<void> {
    await db.query(`DELETE FROM patient_documents WHERE patient_id = $1 AND id = $2`, [patientId, documentId]);
  }

  /**
   * Fusion de dossiers : les documents suivent le dossier conservé. Le fichier ne bouge pas
   * (sa clé de stockage reste valable) ; seul le rattachement change.
   */
  async mergeInto(source: string, target: string, db: Db): Promise<number> {
    const { rowCount } = await db.query(`UPDATE patient_documents SET patient_id = $2 WHERE patient_id = $1`, [source, target]);
    return rowCount ?? 0;
  }

  /**
   * Événement « document ajouté » (diffusion temps réel) : jamais le titre ni le nom du fichier.
   * Retourne son identifiant, qui sert de clé à la notification (une seule par événement).
   */
  async insertAddedEvent(
    data: { documentId: string; patientId: string; category: DocumentCategory; uploadedByRole: 'patient' | 'doctor' },
    db: Db,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('document', $1, 'document.added', $2) RETURNING id::text AS id`,
      [data.documentId, JSON.stringify(data)],
    );
    return rows[0]!.id;
  }
}
