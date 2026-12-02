/**
 * Consultation publique (sans compte) : médecins actifs, soins réservables en ligne avec
 * leur prix, créneaux libres — exactement ce qu'un patient connecté verrait, rien de plus.
 */
import type { ListAvailableSlotsQuery, Page, PaginationQuery, PublicDoctorDto, PublicServiceDto, SlotDto } from '@cura/shared';
import { NotFoundError } from '../../common/errors';
import { decodeCursor, GroupLabelIdCursor, NameIdCursor, toPage } from '../../common/pagination';
import type { AppointmentTypesRepository } from '../appointment-types/appointment-types.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { SlotsService } from '../slots/slots.service';

export class PublicService {
  constructor(
    private readonly deps: { doctors: DoctorsRepository; types: AppointmentTypesRepository; slots: SlotsService },
  ) {}

  async doctors(query: PaginationQuery): Promise<Page<PublicDoctorDto>> {
    // Les patients réservent « au cabinet » : l'agenda du médecin titulaire (pas celui d'un remplaçant).
    const rows = await this.deps.doctors.listActive(query.limit, decodeCursor(query.cursor, NameIdCursor), { onlyTitular: true });
    return toPage(
      rows,
      query.limit,
      (d) => ({ id: d.id, firstName: d.firstName, lastName: d.lastName, specialty: d.specialty, timezone: d.timezone }),
      (r) => [r.sortLast, r.sortFirst, r.id],
    );
  }

  async services(doctorId: string, query: PaginationQuery): Promise<Page<PublicServiceDto>> {
    await this.assertActiveDoctor(doctorId);
    const rows = await this.deps.types.list({
      onlyActive: true,
      onlyOnline: true,
      doctorId,
      limit: query.limit,
      after: decodeCursor(query.cursor, GroupLabelIdCursor),
    });
    return toPage(
      rows,
      query.limit,
      (t) => ({ id: t.id, label: t.label, durationMinutes: t.durationMinutes, priceCents: t.defaultPriceCents }),
      (r) => [r.sortGroup, r.label, r.id],
    );
  }

  /** Mêmes règles que pour un patient connecté : réservable en ligne, après le délai de prévenance. */
  async slots(doctorId: string, query: ListAvailableSlotsQuery): Promise<Page<SlotDto>> {
    await this.assertActiveDoctor(doctorId);
    return this.deps.slots.listAvailable(doctorId, query, 'patient');
  }

  private async assertActiveDoctor(doctorId: string): Promise<void> {
    const doctor = await this.deps.doctors.findById(doctorId);
    if (!doctor || !doctor.isActive) throw new NotFoundError('Médecin');
  }
}
