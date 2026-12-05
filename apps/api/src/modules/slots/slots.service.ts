import type { z } from 'zod';
import type { GenerateSlotsRequest, GenerateSlotsResponse, ListAvailableSlotsQuery, Page, Role, SlotDto, SlotSummaryDto, SlotSummaryQuery } from '@cura/shared';
import { NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { Clock } from '../../common/clock';
import type { AppLogger } from '../../infra/logger';
import type { AppointmentTypesRepository } from '../appointment-types/appointment-types.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { ScheduleOutcome, SlotRecord, SlotsRepository } from './slots.repository';
import type { TransactionManager } from '../../infra/db/transaction';

/** Aperçu : on annule la transaction après le calcul. */
const DRY_RUN = Symbol('dry-run');

export const toSlotDto = (s: SlotRecord): SlotDto => ({
  id: s.id,
  doctorId: s.doctorId,
  startsAt: s.startsAt.toISOString(),
  endsAt: s.endsAt.toISOString(),
});

export class SlotsService {
  constructor(
    private readonly deps: {
      tx: TransactionManager;
      slots: SlotsRepository;
      doctors: DoctorsRepository;
      types: AppointmentTypesRepository;
      clock: Clock;
      logger: AppLogger;
      minLeadMinutes: number;
    },
  ) {}

  /** Disponibilités réelles. Un patient ne voit que les créneaux réservables en ligne et après le délai de prévenance. */
  async listAvailable(doctorId: string, query: ListAvailableSlotsQuery, role: Role): Promise<Page<SlotDto>> {
    const { slots, doctors, types, clock, minLeadMinutes } = this.deps;
    if (!(await doctors.findById(doctorId))) throw new NotFoundError('Médecin');

    let minDuration = 0;
    if (query.appointmentTypeId) {
      const type = await types.findById(query.appointmentTypeId);
      if (!type) throw new NotFoundError('Motif');
      minDuration = type.durationMinutes;
    }

    const isPatient = role === 'patient';
    const earliest = isPatient ? new Date(clock.now().getTime() + minLeadMinutes * 60_000) : clock.now();
    const from = new Date(Math.max(Date.parse(query.from), earliest.getTime()));

    const rows = await slots.listAvailable({
      doctorId,
      from,
      to: new Date(query.to),
      onlineOnly: isPatient,
      minDurationMinutes: minDuration,
      limit: query.limit,
      after: decodeCursor(query.cursor, TimeIdCursor),
    });
    return toPage(rows, query.limit, toSlotDto, (r) => [r.startsAt.toISOString(), r.id]);
  }

  /**
   * Applique des horaires sur une période (ils remplacent les précédents). En aperçu (`dryRun`),
   * tout est calculé dans la transaction puis annulé : le résultat montré est exactement celui
   * qu'aurait l'application à cet instant.
   */
  async generate(doctorId: string, input: z.output<typeof GenerateSlotsRequest>, actorId: string): Promise<GenerateSlotsResponse> {
    const { tx, slots, doctors, clock, logger } = this.deps;
    const doctor = await doctors.findById(doctorId);
    if (!doctor) throw new NotFoundError('Médecin');

    const params = { ...input, doctorId, timezone: doctor.timezone, now: clock.now() };
    let outcome: ScheduleOutcome | undefined;
    try {
      await tx.run(async (db) => {
        outcome = await slots.replaceSchedule(params, db);
        if (input.dryRun) throw DRY_RUN;
      });
    } catch (err) {
      if (err !== DRY_RUN) throw err;
    }
    const o = outcome!;
    if (!input.dryRun) {
      logger.info(
        { event: 'slots.schedule_applied', doctorId, from: input.from, to: input.to, created: o.created, removed: o.removed, unchanged: o.unchanged, skipped: o.skipped, outside: o.outsideCount, actorId },
        'schedule applied',
      );
    }
    return {
      dryRun: input.dryRun,
      created: o.created,
      removed: o.removed,
      unchanged: o.unchanged,
      skipped: o.skipped,
      createdDays: o.createdDays,
      outside: o.outside.map((a) => ({ ...a, startsAt: a.startsAt.toISOString() })),
      outsideCount: o.outsideCount,
    };
  }

  /** Créneaux ouverts par jour sur une période (vue d'ensemble de la page Créneaux). */
  async summary(doctorId: string, query: SlotSummaryQuery): Promise<SlotSummaryDto> {
    const doctor = await this.deps.doctors.findById(doctorId);
    if (!doctor) throw new NotFoundError('Médecin');
    return { days: await this.deps.slots.summary({ doctorId, timezone: doctor.timezone, from: query.from, to: query.to }) };
  }
}
