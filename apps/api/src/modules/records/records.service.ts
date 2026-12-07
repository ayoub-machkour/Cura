/**
 * Rapprochement de dossiers (inscription libre, sans code).
 *
 * 1. Un patient s'inscrit dans l'app → nouveau dossier, il réserve immédiatement.
 * 2. Le système détecte un dossier historique probable (mêmes nom, prénom, date de naissance,
 *    sans compte) → demande de rapprochement pour le secrétariat. Rien n'est révélé au patient.
 * 3. Le secrétariat vérifie (au guichet ou par téléphone) et valide : fusion en UNE transaction.
 *    Le compte est rattaché au dossier historique : tout l'historique apparaît dans l'app.
 */
import { isDeepStrictEqual } from 'node:util';
import type { CreateLinkRequest, LinkRequestDto, MergeResultDto, Page, PaginationQuery } from '@cura/shared';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { SessionRevocationStore } from '../../common/security/session-revocation';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ConsultationsRepository } from '../consultations/consultations.repository';
import type { DocumentsRepository } from '../documents/documents.repository';
import type { MedicalDocumentsRepository } from '../medical-documents/medical-documents.repository';
import type { BillingRepository } from '../billing/billing.repository';
import type { HealthProfileRepository } from '../health-profile/health-profile.repository';
import type { MedicalProfileRecord, MedicalRepository } from '../medical/medical.repository';
import { type MedicalFields, mergeMedicalProfiles } from '../medical/merge-profiles';
import type { PatientsRepository } from '../patients/patients.repository';
import { toPatientDto } from '../patients/patients.service';
import type { RecordsRepository } from './records.repository';



const MEDICAL_FIELDS = [
  'bloodType',
  'emergencyContactName',
  'emergencyContactPhone',
  'notes',
] as const;

const fieldsOf = (r: MedicalProfileRecord): MedicalFields => ({
  bloodType: r.bloodType,
  emergencyContactName: r.emergencyContactName,
  emergencyContactPhone: r.emergencyContactPhone,
  notes: r.notes,
});

interface Deps {
  tx: TransactionManager;
  records: RecordsRepository;
  medical: MedicalRepository;
  healthProfile: HealthProfileRepository;
  documents: DocumentsRepository;
  consultations: ConsultationsRepository;
  medicalDocuments: MedicalDocumentsRepository;
  billing: BillingRepository;
  patients: PatientsRepository;
  revocations: SessionRevocationStore;
  clock: Clock;
  logger: AppLogger;
}

export class RecordsService {
  constructor(private readonly deps: Deps) {}

  async listPending(query: PaginationQuery): Promise<Page<LinkRequestDto>> {
    const rows = await this.deps.records.listPending(query.limit, decodeCursor(query.cursor, TimeIdCursor));
    return toPage(
      rows,
      query.limit,
      (r) => ({
        id: r.id,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
        source: toPatientDto(r.source),
        target: toPatientDto(r.target),
        sourceHasAccount: r.sourceHasAccount,
      }),
      (r) => [r.createdAt.toISOString(), r.id],
    );
  }

  /** Le secrétariat signale lui-même deux dossiers à rapprocher (ex. « j'étais déjà venu »). */
  async request(sourcePatientId: string, input: CreateLinkRequest, actor: AuthPrincipal): Promise<{ id: string }> {
    if (sourcePatientId === input.targetPatientId) {
      throw new BusinessRuleError('SAME_PATIENT', 'Choisissez deux dossiers différents.');
    }
    const { tx, records } = this.deps;
    const id = await tx.run(async (db) => {
      const active = await records.lockActivePatients([sourcePatientId, input.targetPatientId], db);
      if (!active.has(sourcePatientId) || !active.has(input.targetPatientId)) throw new NotFoundError('Patient');
      await this.assertTargetWithoutAccount(input.targetPatientId, db);
      return records.createStaffRequest({ sourcePatientId, targetPatientId: input.targetPatientId, createdBy: actor.sub }, db);
    });
    this.deps.logger.info({ event: 'records.link_requested', requestId: id, actorId: actor.sub }, 'link request created');
    return { id };
  }

  async reject(requestId: string, actor: AuthPrincipal): Promise<void> {
    await this.deps.tx.run(async (db) => {
      const request = await this.deps.records.lockRequest(requestId, db);
      if (!request) throw new NotFoundError('Demande');
      if (request.status !== 'pending') throw new ConflictError('ALREADY_DECIDED', 'Cette demande a déjà été traitée.');
      await this.deps.records.decide(requestId, 'rejected', actor.sub, db);
    });
    this.deps.logger.info({ event: 'records.link_rejected', requestId, actorId: actor.sub }, 'link request rejected');
  }

  /** Fusionne le dossier créé par l'app dans le dossier historique, tout ou rien. */
  async approve(requestId: string, actor: AuthPrincipal): Promise<MergeResultDto> {
    const { tx, records, patients, revocations, clock, logger } = this.deps;

    const result = await tx.run(async (db) => {
      const request = await records.lockRequest(requestId, db);
      if (!request) throw new NotFoundError('Demande');
      if (request.status !== 'pending') throw new ConflictError('ALREADY_DECIDED', 'Cette demande a déjà été traitée.');
      const { sourcePatientId: source, targetPatientId: target } = request;

      const active = await records.lockActivePatients([source, target], db);
      if (!active.has(source) || !active.has(target)) {
        throw new ConflictError('PATIENT_GONE', 'L’un des deux dossiers n’existe plus (déjà fusionné ?). Rejetez cette demande.');
      }
      await this.assertTargetWithoutAccount(target, db);

      const movedAppointments = await records.moveAppointments(source, target, db);
      await this.mergeMedical(source, target, actor, db);
      // Profil santé : éléments et mesures rattachés au dossier conservé, habitudes de vie complétées.
      if (await this.deps.healthProfile.mergeInto(source, target, actor.sub, db)) {
        await this.deps.medical.recordChange({ patientId: target, fields: ['health.merged'], actor: actor }, db);
      }
      // Documents : rattachés au dossier conservé (les fichiers ne bougent pas).
      if ((await this.deps.documents.mergeInto(source, target, db)) > 0) {
        await this.deps.medical.recordChange({ patientId: target, fields: ['documents.merged'], actor: actor }, db);
      }
      // Comptes rendus de consultation : ils suivent le dossier conservé.
      if ((await this.deps.consultations.mergeInto(source, target, db)) > 0) {
        await this.deps.medical.recordChange({ patientId: target, fields: ['consultations.merged'], actor: actor }, db);
      }
      if ((await this.deps.medicalDocuments.mergeInto(source, target, db)) > 0) {
        await this.deps.medical.recordChange({ patientId: target, fields: ['medical_documents.merged'], actor: actor }, db);
      }
      // Notes d'honoraires et paiements : ils suivent le dossier conservé.
      await this.deps.billing.mergeInto(source, target, db);
      await records.moveGuardianships(source, target, db);
      const movedAccounts = await records.moveAccounts(source, target, db);
      await records.removeSelfGuardianships(target, db);
      await records.revokeInvitations([source, target], db);
      await records.archiveAndComplete(source, target, db);
      await records.decide(requestId, 'approved', actor.sub, db);
      await records.closeOtherPending(source, requestId, actor.sub, db);

      const merged = await patients.findById(target, db);
      if (!merged) throw new NotFoundError('Patient');
      return { merged, movedAppointments, movedAccounts, source };
    });

    // Le jeton du patient désigne encore l'ancien dossier : on force un renouvellement (transparent via refresh).
    for (const userId of result.movedAccounts) {
      await revocations.revokeIssuedBefore(userId, clock.now()).catch((err: unknown) =>
        logger.error({ err, userId }, 'session refresh after merge not forced (redis) · effective at token expiry'),
      );
    }
    logger.info(
      { event: 'records.merged', requestId, sourcePatientId: result.source, targetPatientId: result.merged.id, movedAppointments: result.movedAppointments, actorId: actor.sub },
      'patient records merged',
    );
    return { patient: toPatientDto(result.merged), movedAppointments: result.movedAppointments };
  }

  /** Profil médical : union sans perte (cf. mergeMedicalProfiles), modification tracée sur le dossier conservé. */
  private async mergeMedical(source: string, target: string, actor: AuthPrincipal, db: Db): Promise<void> {
    const { medical } = this.deps;
    const fromSource = await medical.find(source, db, true);
    if (!fromSource) return;
    const fromTarget = await medical.find(target, db, true);
    if (!fromTarget) {
      await medical.reassign(source, target, db);
      await medical.recordChange({ patientId: target, fields: [...MEDICAL_FIELDS], actor: actor }, db);
      return;
    }
    const before = fieldsOf(fromTarget);
    const merged = mergeMedicalProfiles(before, fieldsOf(fromSource));
    const changed = MEDICAL_FIELDS.filter((f) => !isDeepStrictEqual(before[f], merged[f]));
    await medical.remove(source, db);
    if (changed.length > 0) {
      await medical.upsert(target, merged, actor.sub, db);
      await medical.recordChange({ patientId: target, fields: changed, actor: actor }, db);
    }
  }

  private async assertTargetWithoutAccount(target: string, db: Db): Promise<void> {
    if (await this.deps.records.hasAccount(target, db)) {
      throw new ConflictError(
        'TARGET_HAS_ACCOUNT',
        'Le dossier historique est déjà lié à un compte de l’application. Choisissez comme dossier conservé celui sans compte.',
      );
    }
  }
}
