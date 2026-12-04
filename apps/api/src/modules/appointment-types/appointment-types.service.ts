/**
 * Catalogue des soins / motifs. Le médecin gère SES soins et leurs prix ; l'admin gère tout,
 * y compris les motifs communs au cabinet (ex. « Première consultation »).
 * Un remplaçant gère ceux du titulaire comme lui, chaque modification restant tracée à son nom.
 */
import type { AppointmentTypeDto, CreateAppointmentTypeRequest, ListAppointmentTypesQuery, Page, UpdateAppointmentTypeRequest } from '@cura/shared';
import { ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, GroupLabelIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { TransactionManager } from '../../infra/db/transaction';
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
      const created = await this.deps.repo.create({ ...input, doctorId }, db);
      await this.deps.activity.record(principal, 'care.created', { subjectId: created.id }, db);
      return created;
    });
    this.deps.logger.info({ event: 'appointment_type.created', appointmentTypeId: type.id, doctorId, actorId: principal.sub }, 'appointment type created');
    return type;
  }

  async update(id: string, changes: UpdateAppointmentTypeRequest, principal: AuthPrincipal): Promise<AppointmentTypeDto> {
    const existing = await this.deps.repo.findById(id);
    // Un médecin ne voit pas (404) les soins des autres ni les motifs communs, réservés à l'admin.
    if (!existing || (principal.role === 'doctor' && existing.doctorId !== principal.did)) throw new NotFoundError('Soin');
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
