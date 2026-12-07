/**
 * Documents médicaux rédigés (ordonnance, arrêt de travail, certificat, lettre d'orientation) et
 * papier à en-tête du médecin.
 *
 * Accès aux documents : règle des données de santé (assertHealthDataAccess) ; seul un MÉDECIN
 * rédige ; le patient ne voit que ce qui lui est envoyé ; seul l'auteur annule. Rien ne se modifie
 * ni ne se supprime : la base le garantit aussi. Les journaux ne contiennent jamais le contenu.
 *
 * Papier à en-tête : le médecin titulaire règle LE SIEN. Le logo et les textes sont lisibles par
 * tout compte connecté (l'application du patient affiche l'en-tête) ; le cachet et la signature
 * ne sortent que pour leur propriétaire (impression au cabinet), jamais vers un patient.
 */
import {
  type CancelMedicalDocumentRequest,
  type CreateMedicalDocumentRequest,
  type DocumentVerificationDto,
  type LetterheadDto,
  type LetterheadImage,
  type ListMedicalDocumentsQuery,
  localDate,
  type MedicalDocumentDto,
  type MedicalDocumentKind,
  type Page,
  type UpdateLetterheadRequest,
} from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ConflictError, DomainError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { CareNotice, CareNotices } from '../notifications/care-notices';
import { detectMime, stripMetadata, UnreadableFileError } from '../documents/file-sanitizer';
import type { PatientAccess } from '../family/patient-access';
import { assertHealthDataAccess } from '../medical/health-data-access';
import type { MedicalRepository } from '../medical/medical.repository';
import type { LetterheadRecord, MedicalDocumentRecord, MedicalDocumentsRepository } from './medical-documents.repository';

/** Image du papier à en-tête : 512 Ko au plus (un logo ou un cachet scanné suffit largement). */
export const LETTERHEAD_IMAGE_MAX_BYTES = 512 * 1024;

export class LetterheadImageError extends DomainError {
  readonly code = 'LETTERHEAD_IMAGE_INVALID';
  readonly httpStatus = 415;
  constructor(message: string) {
    super(message);
  }
}

interface Deps {
  tx: TransactionManager;
  repo: MedicalDocumentsRepository;
  medical: MedicalRepository;
  activity: ActivityRepository;
  access: PatientAccess;
  clock: Clock;
  logger: AppLogger;
  notices: CareNotices;
}

/** Vue d'un document pour le compte connecté (le contenu a été validé à l'écriture par les schémas partagés). */
export function toMedicalDocumentDto(r: MedicalDocumentRecord, principal: AuthPrincipal): MedicalDocumentDto {
  return {
    id: r.id,
    patientId: r.patientId,
    doctorId: r.doctorId,
    consultationId: r.consultationId,
    kind: r.kind,
    issuedOn: r.issuedOn,
    sharedWithPatient: r.sharedWithPatient,
    patient: { firstName: r.patientFirstName, lastName: r.patientLastName, birthDate: r.patientBirthDate, sex: r.patientSex },
    author: { name: r.authorName, asReplacement: r.asReplacement },
    cancelled: r.cancelledAt ? { at: r.cancelledAt.toISOString(), reason: r.cancelledReason ?? '' } : null,
    canCancel: principal.role === 'doctor' && principal.sub === r.authorUserId && r.cancelledAt === null,
    createdAt: r.createdAt.toISOString(),
    verificationCode: r.verificationCode,
    content: r.content,
  } as MedicalDocumentDto;
}

export class MedicalDocumentsService {
  constructor(private readonly deps: Deps) {}

  async list(patientId: string, query: ListMedicalDocumentsQuery, principal: AuthPrincipal): Promise<Page<MedicalDocumentDto>> {
    await this.guard(patientId, principal);
    const after = decodeCursor(query.cursor, TimeIdCursor);
    const rows = await this.deps.repo.list(patientId, {
      limit: query.limit,
      sharedOnly: principal.role === 'patient',
      after: after && { createdAt: after[0], id: after[1] },
    });
    return toPage(rows, query.limit, (r) => toMedicalDocumentDto(r, principal), (r) => [r.createdAt.toISOString(), r.id]);
  }

  async create(patientId: string, input: CreateMedicalDocumentRequest, principal: AuthPrincipal): Promise<MedicalDocumentDto> {
    await this.guard(patientId, principal, 'write');
    if (principal.role !== 'doctor') throw new ForbiddenError('Seul un médecin rédige une ordonnance ou un certificat.');
    const { tx, repo } = this.deps;

    const saved = await tx.run(async (db) => {
      let doctorId: string | null = principal.did;
      if (input.consultationId) {
        doctorId = await repo.consultationDoctor(patientId, input.consultationId, db);
        if (!doctorId) throw new NotFoundError('Consultation');
      }
      if (!doctorId) throw new ForbiddenError('Compte sans agenda de médecin.');
      const today = localDate(this.deps.clock.now(), (await repo.doctorTimezone(doctorId, db)) ?? 'UTC');
      const issuedOn = input.issuedOn ?? today;
      if (issuedOn > today) throw new BusinessRuleError('DOCUMENT_IN_FUTURE', 'Un document ne peut pas être daté dans le futur.');

      const id = await repo.insert(
        {
          patientId,
          doctorId,
          consultationId: input.consultationId ?? null,
          kind: input.kind,
          issuedOn,
          content: input.content,
          sharedWithPatient: input.sharedWithPatient,
          authorUserId: principal.sub,
          asReplacement: principal.rep === true,
        },
        db,
      );
      await this.deps.medical.recordChange({ patientId, fields: [`medical_document.${input.kind}`], actor: principal }, db);
      await this.deps.activity.record(principal, 'medical_document.issued', { patientId, subjectId: id }, db);
      // Copie envoyée dans l'application : le patient est prévenu (gardé au cabinet : rien).
      if (input.sharedWithPatient) await this.deps.notices.record(this.notice(patientId, doctorId, id, input.kind), db);
      return (await repo.find(patientId, id, db))!;
    });
    this.log('medical_document.issued', saved, principal);
    if (saved.sharedWithPatient) await this.deps.notices.push(this.notice(patientId, saved.doctorId, saved.id, saved.kind));
    return toMedicalDocumentDto(saved, principal);
  }

  private notice(patientId: string, doctorId: string, medicalDocumentId: string, documentKind: MedicalDocumentKind): CareNotice {
    return { kind: 'medical_document_written', patientId, doctorId, medicalDocumentId, documentKind };
  }

  async cancel(patientId: string, documentId: string, input: CancelMedicalDocumentRequest, principal: AuthPrincipal): Promise<MedicalDocumentDto> {
    await this.guard(patientId, principal, 'write');
    const { tx, repo } = this.deps;
    const saved = await tx.run(async (db) => {
      const current = await repo.find(patientId, documentId, db, true);
      if (!current) throw new NotFoundError('Document');
      if (current.authorUserId !== principal.sub) {
        throw new ForbiddenError('Seul le médecin qui a rédigé ce document peut l’annuler.');
      }
      if (current.cancelledAt) throw new ConflictError('DOCUMENT_ALREADY_CANCELLED', 'Ce document est déjà annulé.');
      await repo.cancel(documentId, input.reason, principal.sub, db);
      await this.deps.medical.recordChange({ patientId, fields: [`medical_document.${current.kind}.cancelled`], actor: principal }, db);
      await this.deps.activity.record(principal, 'medical_document.cancelled', { patientId, subjectId: documentId }, db);
      return (await repo.find(patientId, documentId, db))!;
    });
    this.log('medical_document.cancelled', saved, principal);
    return toMedicalDocumentDto(saved, principal);
  }

  // --- Papier à en-tête ------------------------------------------------------------------

  /**
   * Page publique (sans compte) : le papier présenté a-t-il bien été délivré par ce cabinet ?
   * Initiales du patient seulement, aucun contenu médical ; un code inconnu donne 404.
   */
  async verify(code: string): Promise<DocumentVerificationDto> {
    const r = await this.deps.repo.findByVerificationCode(code);
    if (!r) throw new NotFoundError('Document');
    return {
      status: r.cancelledOn ? 'cancelled' : 'valid',
      kind: r.kind,
      issuedOn: r.issuedOn,
      doctor: { firstName: r.doctorFirstName, lastName: r.doctorLastName, specialty: r.specialty, registrationNumber: r.registrationNumber },
      replacement: r.asReplacement ? r.authorName : null,
      patientInitials: [r.patientFirstName, r.patientLastName].map(initial).join(' '),
      lineCount: r.lineCount,
      cancelledOn: r.cancelledOn,
    };
  }

  async letterhead(doctorId: string): Promise<LetterheadDto> {
    const l = await this.deps.repo.letterhead(doctorId);
    if (!l) throw new NotFoundError('Médecin');
    return toLetterheadDto(l);
  }

  async updateLetterhead(doctorId: string, input: UpdateLetterheadRequest, principal: AuthPrincipal): Promise<LetterheadDto> {
    await this.assertOwner(doctorId, principal);
    await this.deps.repo.saveLetterhead(doctorId, input);
    this.deps.logger.info({ event: 'letterhead.updated', doctorId, actorId: principal.sub }, 'letterhead updated');
    return this.letterhead(doctorId);
  }

  /** Image envoyée brute : format vérifié sur le contenu, métadonnées retirées. */
  async saveImage(doctorId: string, image: LetterheadImage, body: Buffer, principal: AuthPrincipal): Promise<LetterheadDto> {
    await this.assertOwner(doctorId, principal);
    if (body.length === 0) throw new LetterheadImageError('Le fichier est vide.');
    if (body.length > LETTERHEAD_IMAGE_MAX_BYTES) throw new LetterheadImageError('Image trop lourde : 512 Ko au plus.');
    const mime = detectMime(body);
    if (mime !== 'image/png' && mime !== 'image/jpeg') throw new LetterheadImageError('Formats acceptés : PNG ou JPG.');
    let clean: Buffer;
    try {
      clean = stripMetadata(mime, body);
    } catch (err) {
      if (err instanceof UnreadableFileError) throw new LetterheadImageError('Image illisible ou endommagée.');
      throw err;
    }
    await this.deps.repo.saveImage(doctorId, image, clean, mime);
    this.deps.logger.info({ event: 'letterhead.image_saved', doctorId, image, sizeBytes: clean.length, actorId: principal.sub }, 'letterhead image saved');
    return this.letterhead(doctorId);
  }

  async removeImage(doctorId: string, image: LetterheadImage, principal: AuthPrincipal): Promise<LetterheadDto> {
    await this.assertOwner(doctorId, principal);
    await this.deps.repo.saveImage(doctorId, image, null, null);
    this.deps.logger.info({ event: 'letterhead.image_removed', doctorId, image, actorId: principal.sub }, 'letterhead image removed');
    return this.letterhead(doctorId);
  }

  /** Logo : tout compte connecté. Cachet et signature : leur propriétaire seulement (impression). */
  async readImage(doctorId: string, image: LetterheadImage, principal: AuthPrincipal): Promise<{ data: Buffer; mime: string }> {
    if (image !== 'logo') await this.assertOwner(doctorId, principal);
    const found = await this.deps.repo.readImage(doctorId, image);
    if (!found) throw new NotFoundError('Image');
    return found;
  }

  private async assertOwner(doctorId: string, principal: AuthPrincipal): Promise<void> {
    const own = principal.role === 'doctor' && !principal.rep && principal.did === doctorId;
    if (!own) throw new ForbiddenError('Seul le médecin titulaire règle son papier à en-tête, son cachet et sa signature.');
    if (!(await this.deps.repo.letterhead(doctorId))) throw new NotFoundError('Médecin');
  }

  private guard(patientId: string, principal: AuthPrincipal, mode: 'read' | 'write' = 'read') {
    const { access, logger, medical } = this.deps;
    return assertHealthDataAccess({ access, logger, patientExists: (id) => medical.patientExists(id) }, patientId, principal, mode);
  }

  /** Jamais le contenu (médicaments, motifs) : identifiants et type seulement. */
  private log(event: string, d: MedicalDocumentRecord, principal: AuthPrincipal): void {
    this.deps.logger.info(
      { event, patientId: d.patientId, documentId: d.id, kind: d.kind, actorId: principal.sub, asReplacement: principal.rep === true },
      event,
    );
  }
}

function toLetterheadDto(l: LetterheadRecord): LetterheadDto {
  return {
    doctorId: l.doctorId,
    firstName: l.firstName,
    lastName: l.lastName,
    specialty: l.specialty,
    registrationNumber: l.registrationNumber,
    cabinet: { address: l.address, city: l.city, phone: l.phone },
    titleLines: l.titleLines,
    arabicLines: l.arabicLines,
    inpe: l.inpe,
    footer: l.footer,
    paperSize: l.paperSize ?? 'A5',
    hasLogo: l.hasLogo,
    hasStamp: l.hasStamp,
    hasSignature: l.hasSignature,
    updatedAt: l.updatedAt?.toISOString() ?? null,
  };
}

/** « Amina » → « A. » (premier caractère, même accentué ou en arabe). */
function initial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? `${first.toLocaleUpperCase('fr')}.` : '';
}
