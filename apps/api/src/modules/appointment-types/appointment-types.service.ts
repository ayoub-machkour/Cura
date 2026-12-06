/**
 * Catalogue des soins / motifs. Le médecin gère SES soins et leurs prix ; le médecin titulaire
 * (il administre le cabinet) modifie aussi les motifs communs au cabinet (ex. « Première consultation »).
 * Un remplaçant gère ceux du titulaire comme lui, chaque modification restant tracée à son nom.
 */
import type { AppointmentTypeDto, CreateAppointmentTypeRequest, ListAppointmentTypesQuery, Page, UpdateAppointmentTypeRequest } from '@cura/shared';
import { ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, GroupLabelIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { ActivityRepository } from '../activity/activity.repository';
import type { AppointmentTypesRepository } from './appointment-types.repository';

export class AppointmentTypesService {
  constructor(
    private readonly deps: { tx: TransactionManager; repo: AppointmentTypesRepository; activity: ActivityRepository; logger: AppLogger },
  ) {}

  async create(input: CreateAppointmentTypeRequest, principal: AuthPrincipal): Promise<AppointmentTypeDto> {
    let doctorId = input.doctorId ?? null;
    if (principal.role === 'doctor') {
      // Un médecin ne crée que SES soins (jamais un motif commun au cabinet).
      if (!principal.did) throw new ForbiddenError('Aucun médecin lié à ce compte');
      if (doctorId !== null && doctorId !== principal.did) throw new ForbiddenError('Vous ne pouvez gérer que vos propres soins');
      doctorId = principal.did;
    }
    await this.assertLabelFree(input.label, doctorId);
    const type = await this.deps.tx.run(async (db) => {
      const code = input.code ?? (await this.freeCode(input.label, doctorId, db));
      const created = await this.deps.repo.create({ ...input, code, doctorId }, db);
      await this.deps.activity.record(principal, 'care.created', { subjectId: created.id }, db);
      return created;
    });
    this.deps.logger.info({ event: 'appointment_type.created', appointmentTypeId: type.id, doctorId, actorId: principal.sub }, 'appointment type created');
    return type;
  }

  async update(id: string, changes: UpdateAppointmentTypeRequest, principal: AuthPrincipal): Promise<AppointmentTypeDto> {
    const existing = await this.deps.repo.findById(id);
    // Un médecin ne voit pas (404) les soins d'un confrère ; les motifs communs sont au titulaire,
    // pas à un remplaçant.
    if (!existing || (principal.role === 'doctor' && !(await this.canEdit(existing.doctorId, principal)))) throw new NotFoundError('Soin');
    // Renommé ou réactivé : il ne doit pas faire doublon avec un soin déjà proposé.
    const willBeActive = changes.isActive ?? existing.isActive;
    if (willBeActive && (changes.label !== undefined || changes.isActive === true)) {
      await this.assertLabelFree(changes.label ?? existing.label, existing.doctorId, id);
    }
    const type = await this.deps.tx.run(async (db) => {
      const updated = await this.deps.repo.update(id, changes, db);
      if (!updated) throw new NotFoundError('Soin');
      await this.deps.activity.record(principal, 'care.updated', { subjectId: id }, db);
      return updated;
    });
    this.deps.logger.info({ event: 'appointment_type.updated', appointmentTypeId: id, fields: Object.keys(changes), actorId: principal.sub }, 'appointment type updated');
    return type;
  }

  private async canEdit(typeDoctorId: string | null, principal: AuthPrincipal): Promise<boolean> {
    if (!principal.did) return false;
    if (typeDoctorId !== null) return typeDoctorId === principal.did;
    return !principal.rep && (await this.deps.repo.isTitular(principal.did));
  }

  /** Code interne tiré du nom (« Détartrage complet » → DETARTRAGE_COMPLET), suffixé s'il est déjà pris. */
  private async freeCode(label: string, doctorId: string | null, db: Db): Promise<string> {
    const base = codeFromLabel(label);
    const taken = await this.deps.repo.codesStartingWith(base, doctorId, db);
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const candidate = `${base.slice(0, 32 - String(n).length - 1)}_${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  /** Deux soins actifs du même nom chez un médecin : le patient ne saurait pas lequel choisir. */
  private async assertLabelFree(label: string, doctorId: string | null, excludeId?: string): Promise<void> {
    if (await this.deps.repo.findActiveLabelConflict(label, doctorId, excludeId)) {
      throw new ConflictError(
        'LABEL_TAKEN',
        `Un soin « ${label.trim()} » est déjà proposé. Modifiez son prix ou sa durée plutôt que d’en créer un second.`,
      );
    }
  }

  /** Un patient ne voit que les soins actifs réservables en ligne ; le personnel voit tout. Paginé. */
  async listFor(principal: AuthPrincipal, query: ListAppointmentTypesQuery): Promise<Page<AppointmentTypeDto>> {
    const isPatient = principal.role === 'patient';
    const rows = await this.deps.repo.list({
      onlyActive: isPatient,
      onlyOnline: isPatient,
      doctorId: query.doctorId,
      limit: query.limit,
      after: decodeCursor(query.cursor, GroupLabelIdCursor),
    });
    return toPage(rows, query.limit, ({ sortGroup: _g, ...type }) => type, (r) => [r.sortGroup, r.label, r.id]);
  }
}

/** Lettres latines sans accents, chiffres et `_` (2 à 32 caractères). Nom sans lettre latine → SOIN. */
export function codeFromLabel(label: string): string {
  const slug = label
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28)
    .replace(/_+$/, '');
  return slug.length >= 2 ? slug : 'SOIN';
}
