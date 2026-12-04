/**
 * Profil santé : antécédents, traitements, allergies, antécédents familiaux, opérations, vaccins,
 * habitudes de vie, mesures. Mêmes règles d'accès que le profil médical (assertHealthDataAccess).
 * Chaque modification est tracée (QUI, QUELLE rubrique, QUAND) ; les valeurs ne sont jamais
 * recopiées dans la trace ni dans les journaux.
 */
import {
  type CreateMeasurementRequest,
  type HealthEntryDto,
  type HealthEntryKind,
  type HealthEntryRequest,
  type HealthProfileDto,
  LIMITS,
  type Lifestyle,
  type LifestyleDto,
  type MeasurementDto,
} from '@cura/shared';
import { BusinessRuleError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { PatientAccess } from '../family/patient-access';
import { assertHealthDataAccess } from '../medical/health-data-access';
import type { MedicalRepository } from '../medical/medical.repository';
import type { HealthEntryRecord, HealthProfileRepository, LifestyleRecord } from './health-profile.repository';

interface Deps {
  tx: TransactionManager;
  repo: HealthProfileRepository;
  medical: MedicalRepository;
  activity: ActivityRepository;
  access: PatientAccess;
  logger: AppLogger;
}

const toEntryDto = (r: HealthEntryRecord): HealthEntryDto => ({ ...r, updatedAt: r.updatedAt.toISOString() });
const toLifestyleDto = (r: LifestyleRecord | null): LifestyleDto =>
  r
    ? { tobacco: r.tobacco, alcohol: r.alcohol, activity: r.activity, updatedAt: r.updatedAt.toISOString() }
    : { tobacco: null, alcohol: null, activity: null, updatedAt: null };

/** Rubrique tracée dans l'historique des modifications (jamais la valeur). */
const section = (kind: HealthEntryKind) => `health.${kind}`;

export class HealthProfileService {
  constructor(private readonly deps: Deps) {}

  async get(patientId: string, principal: AuthPrincipal): Promise<HealthProfileDto> {
    await this.guard(patientId, principal);
    const { repo } = this.deps;
    const [entries, lifestyle, measurements] = await Promise.all([
      repo.listEntries(patientId),
      repo.findLifestyle(patientId),
      repo.listMeasurements(patientId),
    ]);
    return { patientId, entries: entries.map(toEntryDto), lifestyle: toLifestyleDto(lifestyle), measurements };
  }

  async addEntry(patientId: string, input: HealthEntryRequest, principal: AuthPrincipal): Promise<HealthEntryDto> {
    await this.guard(patientId, principal, 'write');
    const saved = await this.deps.tx.run(async (db) => {
      // Verrou du dossier : deux ajouts simultanés ne dépassent pas la limite.
      await this.deps.repo.lockPatient(patientId, db);
      if ((await this.deps.repo.countEntries(patientId, input.kind, db)) >= LIMITS.healthEntriesPerKind) {
        throw new BusinessRuleError('HEALTH_LIMIT', `${LIMITS.healthEntriesPerKind} éléments au plus dans cette rubrique.`);
      }
      const entry = await this.deps.repo.insertEntry(patientId, input, principal.sub, db);
      await this.trace(patientId, [section(input.kind)], principal, db);
      return entry;
    });
    this.log('health.entry_added', patientId, principal, section(input.kind));
    return toEntryDto(saved);
  }

  async updateEntry(patientId: string, entryId: string, input: HealthEntryRequest, principal: AuthPrincipal): Promise<HealthEntryDto> {
    await this.guard(patientId, principal, 'write');
    const saved = await this.deps.tx.run(async (db) => {
      const current = await this.deps.repo.findEntry(patientId, entryId, db, true);
      if (!current) throw new NotFoundError('Élément');
      if (current.kind !== input.kind) {
        throw new BusinessRuleError('HEALTH_KIND_IMMUTABLE', 'La rubrique d’un élément ne change pas : supprimez-le puis ajoutez-le dans la bonne rubrique.');
      }
      const entry = (await this.deps.repo.updateEntry(patientId, entryId, input, principal.sub, db))!;
      await this.trace(patientId, [section(input.kind)], principal, db);
      return entry;
    });
    this.log('health.entry_updated', patientId, principal, section(input.kind));
    return toEntryDto(saved);
  }

  async removeEntry(patientId: string, entryId: string, principal: AuthPrincipal): Promise<void> {
    await this.guard(patientId, principal, 'write');
    const kind = await this.deps.tx.run(async (db) => {
      const removed = await this.deps.repo.deleteEntry(patientId, entryId, db);
      if (!removed) throw new NotFoundError('Élément');
      await this.trace(patientId, [section(removed)], principal, db);
      return removed;
    });
    this.log('health.entry_removed', patientId, principal, section(kind));
  }

  async updateLifestyle(patientId: string, input: Lifestyle, principal: AuthPrincipal): Promise<LifestyleDto> {
    await this.guard(patientId, principal, 'write');
    const saved = await this.deps.tx.run(async (db) => {
      const before = await this.deps.repo.findLifestyle(patientId, db, true);
      const changed = (['tobacco', 'alcohol', 'activity'] as const).filter((f) => (before?.[f] ?? null) !== input[f]);
      if (changed.length === 0) return before;
      const record = await this.deps.repo.upsertLifestyle(patientId, input, principal.sub, db);
      await this.trace(patientId, changed.map((f) => `lifestyle.${f}`), principal, db);
      return record;
    });
    this.log('health.lifestyle_updated', patientId, principal, 'lifestyle');
    return toLifestyleDto(saved);
  }

  async addMeasurement(patientId: string, input: CreateMeasurementRequest, principal: AuthPrincipal): Promise<MeasurementDto> {
    await this.guard(patientId, principal, 'write');
    const saved = await this.deps.tx.run(async (db) => {
      const m = await this.deps.repo.insertMeasurement(patientId, input, principal.sub, db);
      await this.trace(patientId, ['measurements'], principal, db);
      return m;
    });
    this.log('health.measurement_added', patientId, principal, 'measurements');
    return saved;
  }

  async removeMeasurement(patientId: string, measurementId: string, principal: AuthPrincipal): Promise<void> {
    await this.guard(patientId, principal, 'write');
    await this.deps.tx.run(async (db) => {
      if (!(await this.deps.repo.deleteMeasurement(patientId, measurementId, db))) throw new NotFoundError('Mesure');
      await this.trace(patientId, ['measurements'], principal, db);
    });
    this.log('health.measurement_removed', patientId, principal, 'measurements');
  }

  private guard(patientId: string, principal: AuthPrincipal, mode: 'read' | 'write' = 'read'): Promise<void> {
    const { access, medical, logger } = this.deps;
    return assertHealthDataAccess({ access, logger, patientExists: (id) => medical.patientExists(id) }, patientId, principal, mode);
  }

  private async trace(patientId: string, fields: string[], principal: AuthPrincipal, db: Parameters<MedicalRepository['recordChange']>[1]) {
    await this.deps.medical.recordChange({ patientId, fields, actor: principal }, db);
    await this.deps.activity.record(principal, 'health.updated', { patientId }, db);
  }

  private log(event: string, patientId: string, principal: AuthPrincipal, field: string): void {
    this.deps.logger.info({ event, patientId, field, actorId: principal.sub, role: principal.role }, 'health profile changed');
  }
}
