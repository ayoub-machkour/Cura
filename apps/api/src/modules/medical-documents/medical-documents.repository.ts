/**
 * Documents médicaux rédigés et papier à en-tête : SQL uniquement. Les documents portent toujours
 * sur UN dossier (patient_id).
 */
import type { Pool } from 'pg';
import type { LetterheadImage, MedicalDocumentKind, UpdateLetterheadRequest } from '@cura/shared';
import { ConflictError } from '../../common/errors';
import { type Db, isConstraintViolation } from '../../infra/db/transaction';

export interface MedicalDocumentRecord {
  id: string;
  patientId: string;
  doctorId: string;
  consultationId: string | null;
  kind: MedicalDocumentKind;
  issuedOn: string;
  content: Record<string, unknown>;
  sharedWithPatient: boolean;
  patientFirstName: string;
  patientLastName: string;
  patientBirthDate: string;
  patientSex: 'F' | 'M' | null;
  authorUserId: string;
  authorName: string;
  asReplacement: boolean;
  cancelledAt: Date | null;
  cancelledReason: string | null;
  createdAt: Date;
  verificationCode: string;
}

/** Ce que la page publique de vérification peut lire : jamais le contenu médical. */
export interface VerificationRecord {
  kind: MedicalDocumentKind;
  issuedOn: string;
  cancelledOn: string | null;
  asReplacement: boolean;
  authorName: string;
  doctorFirstName: string;
  doctorLastName: string;
  specialty: string;
  registrationNumber: string;
  patientFirstName: string;
  patientLastName: string;
  lineCount: number | null;
}

export interface LetterheadRecord {
  doctorId: string;
  firstName: string;
  lastName: string;
  specialty: string;
  registrationNumber: string;
  timezone: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  titleLines: string | null;
  arabicLines: string | null;
  inpe: string | null;
  footer: string | null;
  paperSize: 'A5' | 'A4' | null;
  hasLogo: boolean;
  hasStamp: boolean;
  hasSignature: boolean;
  updatedAt: Date | null;
}

const COLUMNS = `m.id, m.patient_id AS "patientId", m.doctor_id AS "doctorId", m.consultation_id AS "consultationId", m.kind,
  to_char(m.issued_on, 'YYYY-MM-DD') AS "issuedOn", m.content, m.shared_with_patient AS "sharedWithPatient",
  p.first_name AS "patientFirstName", p.last_name AS "patientLastName", to_char(p.birth_date, 'YYYY-MM-DD') AS "patientBirthDate",
  p.sex AS "patientSex", m.author_user_id AS "authorUserId", concat_ws(' ', ad.first_name, ad.last_name) AS "authorName",
  m.as_replacement AS "asReplacement", m.cancelled_at AS "cancelledAt", m.cancelled_reason AS "cancelledReason", m.created_at AS "createdAt",
  m.verification_code AS "verificationCode"`;
const FROM = `medical_documents m
  JOIN patients p ON p.id = m.patient_id
  JOIN users au ON au.id = m.author_user_id LEFT JOIN doctors ad ON ad.id = au.doctor_id`;

/** Colonne de chaque image du papier à en-tête (noms fixes : jamais issus de la requête). */
const IMAGE_COLUMNS: Record<LetterheadImage, { data: string; mime: string }> = {
  logo: { data: 'logo', mime: 'logo_mime' },
  stamp: { data: 'stamp', mime: 'stamp_mime' },
  signature: { data: 'signature', mime: 'signature_mime' },
};

export class MedicalDocumentsRepository {
  constructor(private readonly pool: Pool) {}

  async insert(
    d: {
      patientId: string;
      doctorId: string;
      consultationId: string | null;
      kind: MedicalDocumentKind;
      issuedOn: string;
      content: unknown;
      sharedWithPatient: boolean;
      authorUserId: string;
      asReplacement: boolean;
    },
    db: Db,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO medical_documents (patient_id, doctor_id, consultation_id, kind, issued_on, content, shared_with_patient,
                                      author_user_id, as_replacement)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [d.patientId, d.doctorId, d.consultationId, d.kind, d.issuedOn, JSON.stringify(d.content), d.sharedWithPatient, d.authorUserId, d.asReplacement],
    );
    return rows[0]!.id;
  }

  /** Plus récents d'abord ; keyset sur (created_at, id). Le patient ne voit que ce qui lui est envoyé. */
  async list(
    patientId: string,
    opts: { limit: number; sharedOnly: boolean; after?: { createdAt: string; id: string } },
  ): Promise<MedicalDocumentRecord[]> {
    const params: unknown[] = [patientId, opts.limit + 1];
    let where = 'm.patient_id = $1';
    if (opts.sharedOnly) where += ' AND m.shared_with_patient';
    if (opts.after) {
      params.push(opts.after.createdAt, opts.after.id);
      where += ` AND (m.created_at, m.id) < ($3::timestamptz, $4::uuid)`;
    }
    const { rows } = await this.pool.query<MedicalDocumentRecord>(
      `SELECT ${COLUMNS} FROM ${FROM} WHERE ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT $2`,
      params,
    );
    return rows;
  }

  async listForConsultations(patientId: string, consultationIds: string[], sharedOnly: boolean): Promise<MedicalDocumentRecord[]> {
    if (consultationIds.length === 0) return [];
    const { rows } = await this.pool.query<MedicalDocumentRecord>(
      `SELECT ${COLUMNS} FROM ${FROM}
        WHERE m.patient_id = $1 AND m.consultation_id = ANY($2::uuid[]) ${sharedOnly ? 'AND m.shared_with_patient' : ''}
        ORDER BY m.created_at, m.id`,
      [patientId, consultationIds],
    );
    return rows;
  }

  async find(patientId: string, id: string, db: Db = this.pool, forUpdate = false): Promise<MedicalDocumentRecord | null> {
    const { rows } = await db.query<MedicalDocumentRecord>(
      `SELECT ${COLUMNS} FROM ${FROM} WHERE m.patient_id = $1 AND m.id = $2${forUpdate ? ' FOR UPDATE OF m' : ''}`,
      [patientId, id],
    );
    return rows[0] ?? null;
  }

  async cancel(id: string, reason: string, userId: string, db: Db): Promise<void> {
    await db.query(`UPDATE medical_documents SET cancelled_at = now(), cancelled_reason = $2, cancelled_by = $3 WHERE id = $1`, [id, reason, userId]);
  }

  /** Agenda du compte rendu auquel le document est rattaché (même dossier), sinon null. */
  async consultationDoctor(patientId: string, consultationId: string, db: Db): Promise<string | null> {
    const { rows } = await db.query<{ doctorId: string }>(
      `SELECT doctor_id AS "doctorId" FROM consultations WHERE id = $1 AND patient_id = $2`,
      [consultationId, patientId],
    );
    return rows[0]?.doctorId ?? null;
  }

  async doctorTimezone(doctorId: string, db: Db = this.pool): Promise<string | null> {
    const { rows } = await db.query<{ timezone: string }>(`SELECT timezone FROM doctors WHERE id = $1`, [doctorId]);
    return rows[0]?.timezone ?? null;
  }

  /** Code imprimé sur le papier (déjà normalisé) ; recherche par index unique. */
  async findByVerificationCode(code: string): Promise<VerificationRecord | null> {
    const { rows } = await this.pool.query<VerificationRecord>(
      `SELECT m.kind, to_char(m.issued_on, 'YYYY-MM-DD') AS "issuedOn",
              to_char(m.cancelled_at AT TIME ZONE d.timezone, 'YYYY-MM-DD') AS "cancelledOn",
              m.as_replacement AS "asReplacement", concat_ws(' ', ad.first_name, ad.last_name) AS "authorName",
              d.first_name AS "doctorFirstName", d.last_name AS "doctorLastName", d.specialty,
              d.registration_number AS "registrationNumber",
              p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
              CASE WHEN m.kind = 'prescription' AND jsonb_typeof(m.content -> 'items') = 'array'
                   THEN jsonb_array_length(m.content -> 'items') END AS "lineCount"
         FROM ${FROM} JOIN doctors d ON d.id = m.doctor_id
        WHERE m.verification_code = $1`,
      [code],
    );
    return rows[0] ?? null;
  }

  /** Fusion de dossiers : les documents suivent le dossier conservé. */
  async mergeInto(source: string, target: string, db: Db): Promise<number> {
    const { rowCount } = await db.query(`UPDATE medical_documents SET patient_id = $2 WHERE patient_id = $1`, [source, target]);
    return rowCount ?? 0;
  }

  // --- Papier à en-tête ------------------------------------------------------------------

  async letterhead(doctorId: string): Promise<LetterheadRecord | null> {
    const { rows } = await this.pool.query<LetterheadRecord>(
      `SELECT d.id AS "doctorId", d.first_name AS "firstName", d.last_name AS "lastName", d.specialty,
              d.registration_number AS "registrationNumber", d.timezone,
              pr.cabinet_address AS address, pr.cabinet_city AS city, pr.cabinet_phone AS phone,
              l.title_lines AS "titleLines", l.arabic_lines AS "arabicLines", l.inpe, l.footer, l.paper_size AS "paperSize",
              (l.logo IS NOT NULL) AS "hasLogo", (l.stamp IS NOT NULL) AS "hasStamp", (l.signature IS NOT NULL) AS "hasSignature",
              l.updated_at AS "updatedAt"
         FROM doctors d
         LEFT JOIN doctor_profiles pr ON pr.doctor_id = d.id
         LEFT JOIN doctor_letterheads l ON l.doctor_id = d.id
        WHERE d.id = $1`,
      [doctorId],
    );
    const row = rows[0];
    if (!row) return null;
    return { ...row, hasLogo: row.hasLogo === true, hasStamp: row.hasStamp === true, hasSignature: row.hasSignature === true };
  }

  async saveLetterhead(doctorId: string, l: UpdateLetterheadRequest): Promise<void> {
    // Une seule instruction : le n° d'Ordre et l'en-tête changent ensemble, ou pas du tout.
    try {
      await this.pool.query(
        `WITH reg AS (
           UPDATE doctors SET registration_number = $7 WHERE id = $1 AND $7::text IS NOT NULL AND registration_number <> $7
         )
         INSERT INTO doctor_letterheads (doctor_id, title_lines, arabic_lines, inpe, footer, paper_size)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (doctor_id) DO UPDATE SET title_lines = EXCLUDED.title_lines, arabic_lines = EXCLUDED.arabic_lines,
           inpe = EXCLUDED.inpe, footer = EXCLUDED.footer, paper_size = EXCLUDED.paper_size`,
        [doctorId, l.titleLines, l.arabicLines, l.inpe, l.footer, l.paperSize, l.registrationNumber ?? null],
      );
    } catch (err) {
      if (isConstraintViolation(err, 'uq_doctors_registration'))
        throw new ConflictError('REGISTRATION_TAKEN', 'Ce numéro d’inscription à l’Ordre est déjà celui d’un autre médecin du cabinet.');
      throw err;
    }
  }

  async saveImage(doctorId: string, image: LetterheadImage, data: Buffer | null, mime: string | null): Promise<void> {
    const col = IMAGE_COLUMNS[image];
    await this.pool.query(
      `INSERT INTO doctor_letterheads (doctor_id, ${col.data}, ${col.mime}) VALUES ($1, $2, $3)
       ON CONFLICT (doctor_id) DO UPDATE SET ${col.data} = EXCLUDED.${col.data}, ${col.mime} = EXCLUDED.${col.mime}, updated_at = now()`,
      [doctorId, data, mime],
    );
  }

  async readImage(doctorId: string, image: LetterheadImage): Promise<{ data: Buffer; mime: string } | null> {
    const col = IMAGE_COLUMNS[image];
    const { rows } = await this.pool.query<{ data: Buffer | null; mime: string | null }>(
      `SELECT ${col.data} AS data, ${col.mime} AS mime FROM doctor_letterheads WHERE doctor_id = $1`,
      [doctorId],
    );
    const row = rows[0];
    return row?.data && row.mime ? { data: row.data, mime: row.mime } : null;
  }
}
