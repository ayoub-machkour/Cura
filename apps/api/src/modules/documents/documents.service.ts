/**
 * Documents du dossier patient. Mêmes règles d'accès que les données de santé
 * (assertHealthDataAccess) : patient pour lui et ses proches, médecin ; stagiaire en lecture ;
 * jamais le secrétariat.
 *
 * Un document déposé par le médecin ne peut être ni modifié ni supprimé par le patient
 * (c'est une pièce du médecin) ; le médecin peut tout gérer.
 * Les journaux ne contiennent jamais le titre ni le nom du fichier (ils peuvent révéler une maladie).
 */
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  DOCUMENT_MIME_TYPES,
  type DocumentDto,
  type DocumentMimeType,
  type DocumentUsageDto,
  formatFileSize,
  type ListDocumentsQuery,
  type Page,
  type UpdateDocumentRequest,
  type UploadDocumentQuery,
} from '@cura/shared';
import { BusinessRuleError, DomainError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import { DiskDocumentStorage, FileTooLargeError, type StagedFile } from '../../infra/document-storage';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { PatientAccess } from '../family/patient-access';
import { assertHealthDataAccess } from '../medical/health-data-access';
import type { MedicalRepository } from '../medical/medical.repository';
import type { NotificationsRepository } from '../notifications/notifications.repository';
import type { DocumentRecord, DocumentsRepository } from './documents.repository';
import { detectMime, stripMetadata, UnreadableFileError } from './file-sanitizer';
import { inspectPdf } from './pdf-guard';

export class PayloadTooLargeError extends DomainError {
  readonly code = 'DOCUMENT_TOO_LARGE';
  readonly httpStatus = 413;
  constructor(maxBytes: number) {
    super(`Fichier trop volumineux : ${formatFileSize(maxBytes)} au plus.`);
  }
}

export class UnsupportedFileError extends DomainError {
  readonly code = 'DOCUMENT_TYPE_NOT_ALLOWED';
  readonly httpStatus = 415;
  constructor() {
    super('Formats acceptés : PDF, JPG ou PNG.');
  }
}

interface Deps {
  tx: TransactionManager;
  repo: DocumentsRepository;
  medical: MedicalRepository;
  activity: ActivityRepository;
  notifications: NotificationsRepository;
  access: PatientAccess;
  storage: DiskDocumentStorage;
  logger: AppLogger;
  limits: { maxFileBytes: number; quotaBytes: number };
}

export interface DocumentFile {
  document: DocumentDto;
  stream: Readable;
}

export const toDocumentDto = (r: DocumentRecord): DocumentDto => ({
  id: r.id,
  patientId: r.patientId,
  category: r.category,
  title: r.title,
  fileName: r.fileName,
  mimeType: r.mimeType,
  sizeBytes: r.sizeBytes,
  documentDate: r.documentDate,
  uploadedByRole: r.uploadedByRole,
  consultationId: r.consultationId,
  createdAt: r.createdAt.toISOString(),
});

export const isDocumentMime = (v: string): v is DocumentMimeType => (DOCUMENT_MIME_TYPES as readonly string[]).includes(v);

export class DocumentsService {
  constructor(private readonly deps: Deps) {}

  async list(patientId: string, query: ListDocumentsQuery, principal: AuthPrincipal): Promise<Page<DocumentDto>> {
    await this.guard(patientId, principal);
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await this.deps.repo.list(patientId, {
      limit: query.limit,
      category: query.category,
      after: after && { createdAt: after[0], id: after[1] },
    });
    return toPage(rows, query.limit, toDocumentDto, (r) => [r.createdAt.toISOString(), r.id]);
  }

  async usage(patientId: string, principal: AuthPrincipal): Promise<DocumentUsageDto> {
    await this.guard(patientId, principal);
    const { limits } = this.deps;
    return { usedBytes: await this.deps.repo.usedBytes(patientId), quotaBytes: limits.quotaBytes, maxFileBytes: limits.maxFileBytes };
  }

  /**
   * Dépôt : taille comptée pendant la réception, format vérifié sur le contenu, métadonnées des
   * photos retirées, quota vérifié sous verrou, fichier mis en place puis enregistré en base dans
   * la même transaction (en cas d'échec, le fichier est retiré : jamais de fichier orphelin visible).
   */
  async upload(
    patientId: string,
    meta: UploadDocumentQuery,
    file: { declaredType: string; declaredLength: number | null; body: Readable },
    principal: AuthPrincipal,
  ): Promise<DocumentDto> {
    await this.guard(patientId, principal, 'write');
    const { limits, storage, repo, tx } = this.deps;
    if (!isDocumentMime(file.declaredType)) throw new UnsupportedFileError();
    if (file.declaredLength !== null && file.declaredLength > limits.maxFileBytes) throw new PayloadTooLargeError(limits.maxFileBytes);
    if (meta.consultationId !== undefined) await this.assertConsultation(patientId, meta.consultationId, principal);
    // Refus avant réception quand la taille annoncée dépasse déjà le quota.
    if (file.declaredLength !== null && (await repo.usedBytes(patientId)) + file.declaredLength > limits.quotaBytes) {
      throw this.quotaError();
    }

    let staged: StagedFile;
    try {
      staged = await storage.stage(file.body, limits.maxFileBytes);
    } catch (err) {
      if (err instanceof FileTooLargeError) throw new PayloadTooLargeError(limits.maxFileBytes);
      throw err;
    }
    const id = randomUUID();
    const key = DiskDocumentStorage.keyOf(patientId, id);
    let committed = false;
    try {
      if (staged.sizeBytes === 0) throw new BusinessRuleError('DOCUMENT_EMPTY', 'Le fichier est vide.');
      const mime = detectMime(staged.head);
      if (mime === null) throw new UnsupportedFileError();
      if (mime !== file.declaredType) {
        throw new BusinessRuleError('DOCUMENT_TYPE_MISMATCH', 'Le contenu du fichier ne correspond pas à son format.');
      }
      if (mime === 'application/pdf') this.assertSafePdf(await storage.read(staged), principal);
      else staged = await storage.replace(staged, this.clean(mime, await storage.read(staged)));
      const sha256 = await storage.sha256(staged);

      const saved = await tx.run(async (db) => {
        await repo.lockPatient(patientId, db);
        if ((await repo.usedBytes(patientId, db)) + staged.sizeBytes > limits.quotaBytes) throw this.quotaError();
        await storage.commit(staged, key);
        committed = true;
        const doc = await repo.insert(
          {
            id,
            patientId,
            category: meta.category,
            title: meta.title,
            fileName: meta.fileName,
            mimeType: mime,
            sizeBytes: staged.sizeBytes,
            sha256,
            storageKey: key,
            documentDate: meta.documentDate ?? null,
            uploadedBy: principal.sub,
            uploadedByRole: principal.role,
            consultationId: meta.consultationId ?? null,
          },
          db,
        );
        await this.trace(patientId, 'document.added', doc.id, principal, db);
        await this.notifyAdded(doc, principal, db);
        return doc;
      });
      this.log('document.uploaded', saved, principal);
      return toDocumentDto(saved);
    } catch (err) {
      if (committed) await storage.remove(key);
      else await storage.discard(staged);
      throw err;
    }
  }

  async open(patientId: string, documentId: string, principal: AuthPrincipal): Promise<DocumentFile> {
    await this.guard(patientId, principal);
    const doc = await this.deps.repo.find(patientId, documentId);
    if (!doc) throw new NotFoundError('Document');
    this.log('document.downloaded', doc, principal);
    return { document: toDocumentDto(doc), stream: this.deps.storage.openRead(doc.storageKey) };
  }

  async update(patientId: string, documentId: string, input: UpdateDocumentRequest, principal: AuthPrincipal): Promise<DocumentDto> {
    await this.guard(patientId, principal, 'write');
    const saved = await this.deps.tx.run(async (db) => {
      const current = await this.deps.repo.find(patientId, documentId, db, true);
      if (!current) throw new NotFoundError('Document');
      this.assertCanManage(current, principal);
      const doc = (await this.deps.repo.update(patientId, documentId, input, db))!;
      await this.trace(patientId, 'document.updated', documentId, principal, db);
      return doc;
    });
    this.log('document.updated', saved, principal);
    return toDocumentDto(saved);
  }

  async remove(patientId: string, documentId: string, principal: AuthPrincipal): Promise<void> {
    await this.guard(patientId, principal, 'write');
    const removed = await this.deps.tx.run(async (db) => {
      const current = await this.deps.repo.find(patientId, documentId, db, true);
      if (!current) throw new NotFoundError('Document');
      this.assertCanManage(current, principal);
      await this.deps.repo.delete(patientId, documentId, db);
      await this.trace(patientId, 'document.deleted', documentId, principal, db);
      return current;
    });
    // Après validation en base : un échec ici laisse au pire un fichier inaccessible (signalé), jamais l'inverse.
    await this.deps.storage.remove(removed.storageKey).catch((err: unknown) =>
      this.deps.logger.error({ err, event: 'document.file_not_removed', documentId }, 'document file not removed'),
    );
    this.log('document.deleted', removed, principal);
  }

  /**
   * Prévient l'autre partie, dans la transaction du dépôt : document du médecin → le patient (et les
   * proches qui gèrent son dossier) ; document du patient → les soignants. Jamais soi-même.
   */
  private async notifyAdded(doc: DocumentRecord, principal: AuthPrincipal, db: Parameters<MedicalRepository['recordChange']>[1]) {
    if (principal.role !== 'patient' && principal.role !== 'doctor') return;
    const fromPatient = principal.role === 'patient';
    const sourceEventId = await this.deps.repo.insertAddedEvent(
      { documentId: doc.id, patientId: doc.patientId, category: doc.category, uploadedByRole: principal.role },
      db,
    );
    await this.deps.notifications.insert(
      {
        audience: fromPatient ? 'cabinet' : 'patient',
        kind: fromPatient ? 'document_added_by_patient' : 'document_added_by_cabinet',
        doctorId: null,
        patientId: doc.patientId,
        appointmentId: null,
        appointmentTypeId: null,
        startsAt: null,
        documentId: doc.id,
        documentCategory: doc.category,
        sourceEventId,
      },
      db,
    );
  }

  /** Rattacher à un compte rendu : un médecin seulement, et un compte rendu de CE dossier. */
  private async assertConsultation(patientId: string, consultationId: string, principal: AuthPrincipal): Promise<void> {
    if (principal.role !== 'doctor') throw new ForbiddenError('Seul le médecin rattache un document à une consultation.');
    if (!(await this.deps.repo.consultationExists(patientId, consultationId))) throw new NotFoundError('Consultation');
  }

  /** Une pièce déposée par le médecin reste sous sa responsabilité. */
  private assertCanManage(doc: DocumentRecord, principal: AuthPrincipal): void {
    if (principal.role === 'patient' && doc.uploadedByRole !== 'patient') {
      throw new ForbiddenError('Ce document a été ajouté par votre médecin : seul le cabinet peut le modifier ou le supprimer.');
    }
  }

  /** PDF avec script, fichier joint ou lancement de programme : refusé (jamais stocké ni ouvert). */
  private assertSafePdf(content: Buffer, principal: AuthPrincipal): void {
    const verdict = inspectPdf(content);
    if (verdict.ok) return;
    this.deps.logger.warn({ event: 'document.pdf_rejected', reason: verdict.reason, userId: principal.sub, role: principal.role }, 'pdf rejected');
    throw new BusinessRuleError(
      'DOCUMENT_ACTIVE_CONTENT',
      'Ce PDF contient du contenu actif (script, fichier joint ou lancement de programme) : refusé par sécurité. Envoyez une photo du document à la place.',
    );
  }

  private clean(mime: DocumentMimeType, content: Buffer): Buffer {
    try {
      return stripMetadata(mime, content);
    } catch (err) {
      if (err instanceof UnreadableFileError) throw new BusinessRuleError('DOCUMENT_UNREADABLE', 'Image illisible ou endommagée.');
      throw err;
    }
  }

  private quotaError(): BusinessRuleError {
    return new BusinessRuleError(
      'DOCUMENT_QUOTA',
      `Espace plein : ${formatFileSize(this.deps.limits.quotaBytes)} au plus par dossier. Supprimez des documents pour en ajouter.`,
    );
  }

  private async trace(
    patientId: string,
    action: 'document.added' | 'document.updated' | 'document.deleted',
    documentId: string,
    principal: AuthPrincipal,
    db: Parameters<MedicalRepository['recordChange']>[1],
  ) {
    await this.deps.medical.recordChange({ patientId, fields: ['documents'], actor: principal }, db);
    await this.deps.activity.record(principal, action, { patientId, subjectId: documentId }, db);
  }

  private guard(patientId: string, principal: AuthPrincipal, mode: 'read' | 'write' = 'read') {
    const { access, logger, medical } = this.deps;
    return assertHealthDataAccess({ access, logger, patientExists: (id) => medical.patientExists(id) }, patientId, principal, mode);
  }

  /** Jamais le titre ni le nom du fichier : seulement identifiants, catégorie, format et taille. */
  private log(event: string, doc: DocumentRecord, principal: AuthPrincipal): void {
    this.deps.logger.info(
      { event, patientId: doc.patientId, documentId: doc.id, category: doc.category, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, actorId: principal.sub, role: principal.role },
      event,
    );
  }
}
