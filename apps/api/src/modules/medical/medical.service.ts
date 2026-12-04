/**
 * Profil médical : groupe sanguin, contact d'urgence, notes (le reste est dans le profil santé).
 * Accès : le MÉDECIN et le patient (ou le proche qui gère son dossier). Pas le secrétariat ni l'admin.
 * Chaque modification est tracée (champs modifiés, auteur, date) ; les valeurs ne sont jamais loggées.
 */
import { isDeepStrictEqual } from 'node:util';
import type { MedicalProfileDto, UpdateMedicalProfileRequest } from '@cura/shared';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { PatientAccess } from '../family/patient-access';
import { assertHealthDataAccess } from './health-data-access';
import type { MedicalProfileRecord, MedicalRepository } from './medical.repository';

const FIELDS = [
  'bloodType',
  'emergencyContactName',
  'emergencyContactPhone',
  'notes',
] as const satisfies readonly (keyof UpdateMedicalProfileRequest)[];

const EMPTY: Omit<MedicalProfileDto, 'patientId'> = {
  bloodType: null,
  emergencyContactName: null,
  emergencyContactPhone: null,
  notes: null,
  updatedAt: null,
};

const toDto = (patientId: string, r: MedicalProfileRecord | null): MedicalProfileDto =>
  r ? { ...r, patientId, updatedAt: r.updatedAt.toISOString() } : { ...EMPTY, patientId };

interface Deps {
  tx: TransactionManager;
  repo: MedicalRepository;
  activity: ActivityRepository;
  access: PatientAccess;
  logger: AppLogger;
}

export class MedicalService {
  constructor(private readonly deps: Deps) {}

  async get(patientId: string, principal: AuthPrincipal): Promise<MedicalProfileDto> {
    await this.assertAccess(patientId, principal);
    return toDto(patientId, await this.deps.repo.find(patientId));
  }

  /** Remplace le profil (les listes sont envoyées complètes : pas d'ambiguïté d'ajout/suppression). */
  async update(patientId: string, input: UpdateMedicalProfileRequest, principal: AuthPrincipal): Promise<MedicalProfileDto> {
    await this.assertAccess(patientId, principal, 'write');
    const { tx, repo, logger } = this.deps;

    const { saved, changed } = await tx.run(async (db) => {
      const before = toDto(patientId, await repo.find(patientId, db, true));
      const changedFields = FIELDS.filter((f) => !isDeepStrictEqual(before[f], input[f]));
      if (changedFields.length === 0) return { saved: before, changed: changedFields };
      const record = await repo.upsert(patientId, input, principal.sub, db);
      await repo.recordChange({ patientId, fields: changedFields, actor: principal }, db);
      await this.deps.activity.record(principal, 'medical.updated', { patientId }, db);
      return { saved: toDto(patientId, record), changed: changedFields };
    });

    if (changed.length > 0) {
      logger.info({ event: 'medical_profile.updated', patientId, fields: changed, actorId: principal.sub, role: principal.role }, 'medical profile updated');
    }
    return saved;
  }

  private assertAccess(patientId: string, principal: AuthPrincipal, mode: 'read' | 'write' = 'read'): Promise<void> {
    const { access, repo, logger } = this.deps;
    return assertHealthDataAccess({ access, logger, patientExists: (id) => repo.patientExists(id) }, patientId, principal, mode);
  }
}
