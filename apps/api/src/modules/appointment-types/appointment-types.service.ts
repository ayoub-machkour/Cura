/**
 * Catalogue des soins / motifs. Le médecin gère SES soins et leurs prix ; l'admin gère tout,
 * y compris les motifs communs au cabinet (ex. « Première consultation »).
 */
import type { AppointmentTypeDto, CreateAppointmentTypeRequest, ListAppointmentTypesQuery, Page, UpdateAppointmentTypeRequest } from '@cura/shared';
import { ConflictError, ForbiddenError, NotFoundError } from '../../common/errors';
import { decodeCursor, GroupLabelIdCursor, toPage } from '../../common/pagination';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { AppLogger } from '../../infra/logger';
import type { AppointmentTypesRepository } from './appointment-types.repository';

export class AppointmentTypesService {
  constructor(
    private readonly repo: AppointmentTypesRepository,
    private readonly logger: AppLogger,
  ) {}

  async create(input: CreateAppointmentTypeRequest, principal: AuthPrincipal): Promise<AppointmentTypeDto> {
    let doctorId = input.doctorId ?? null;
    if (principal.rep) throw new ForbiddenError('Les soins et tarifs sont gérés par le médecin titulaire.');
    if (principal.role === 'doctor') {
      // Un médecin ne crée que SES soins (jamais un motif commun au cabinet).
      if (!principal.did) throw new ForbiddenError('Aucun médecin lié à ce compte');
      if (doctorId !== null && doctorId !== principal.did) throw new ForbiddenError('Vous ne pouvez gérer que vos propres soins');
      doctorId = principal.did;
    }
    await this.assertLabelFree(input.label, doctorId);
    const type = await this.repo.create({ ...input, doctorId });
    this.logger.info({ event: 'appointment_type.created', appointmentTypeId: type.id, doctorId, actorId: principal.sub }, 'appointment type created');
    return type;
  }

  async update(id: string, changes: UpdateAppointmentTypeRequest, principal: AuthPrincipal): Promise<AppointmentTypeDto> {
    if (principal.rep) throw new ForbiddenError('Les soins et tarifs sont gérés par le médecin titulaire.');
    const existing = await this.repo.findById(id);
    // Un médecin ne voit pas (404) les soins des autres ni les motifs communs, réservés à l'admin.
    if (!existing || (principal.role === 'doctor' && existing.doctorId !== principal.did)) throw new NotFoundError('Soin');
    // Renommé ou réactivé : il ne doit pas faire doublon avec un soin déjà proposé.
    const willBeActive = changes.isActive ?? existing.isActive;
    if (willBeActive && (changes.label !== undefined || changes.isActive === true)) {
      await this.assertLabelFree(changes.label ?? existing.label, existing.doctorId, id);
    }
    const type = await this.repo.update(id, changes);
    if (!type) throw new NotFoundError('Soin');
    this.logger.info({ event: 'appointment_type.updated', appointmentTypeId: id, fields: Object.keys(changes), actorId: principal.sub }, 'appointment type updated');
    return type;
  }

  /** Deux soins actifs du même nom chez un médecin : le patient ne saurait pas lequel choisir. */
  private async assertLabelFree(label: string, doctorId: string | null, excludeId?: string): Promise<void> {
    if (await this.repo.findActiveLabelConflict(label, doctorId, excludeId)) {
      throw new ConflictError(
        'LABEL_TAKEN',
        `Un soin « ${label.trim()} » est déjà proposé. Modifiez son prix ou sa durée plutôt que d’en créer un second.`,
      );
    }
  }

  /** Un patient ne voit que les soins actifs réservables en ligne ; le personnel voit tout. Paginé. */
  async listFor(principal: AuthPrincipal, query: ListAppointmentTypesQuery): Promise<Page<AppointmentTypeDto>> {
    const isPatient = principal.role === 'patient';
    const rows = await this.repo.list({
      onlyActive: isPatient,
      onlyOnline: isPatient,
      doctorId: query.doctorId,
      limit: query.limit,
      after: decodeCursor(query.cursor, GroupLabelIdCursor),
    });
    return toPage(rows, query.limit, ({ sortGroup: _g, ...type }) => type, (r) => [r.sortGroup, r.label, r.id]);
  }
}
