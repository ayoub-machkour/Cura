import type { z } from 'zod';
import type { GenerateSlotsRequest, GenerateSlotsResponse, ListAvailableSlotsQuery, Page, Role, SlotDto } from '@cura/shared';
import { NotFoundError } from '../../common/errors';
import { decodeCursor, TimeIdCursor, toPage } from '../../common/pagination';
import type { Clock } from '../../common/clock';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { AppLogger } from '../../infra/logger';
import type { AppointmentTypesRepository } from '../appointment-types/appointment-types.repository';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { ScheduleOutcome, SlotRecord, SlotsRepository } from './slots.repository';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import { localDate } from '@cura/shared';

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
      /** Dossiers gérés par un patient : les places de liste d'attente qui leur sont proposées restent visibles. */
      managedPatientIds: (principal: AuthPrincipal) => Promise<string[]>;
      /** Jours de fermeture (fériés non travaillés, congés) d'une période, en dates du cabinet. */
      closedDays: (doctorId: string, from: string, to: string, db?: Db) => Promise<string[]>;
    },
  ) {}

  /** Disponibilités réelles. Un patient ne voit que les créneaux réservables en ligne et après le délai de prévenance. */
  async listAvailable(doctorId: string, query: ListAvailableSlotsQuery, viewer: AuthPrincipal | 'public'): Promise<Page<SlotDto>> {
    const role: Role = viewer === 'public' ? 'patient' : viewer.role;
    const { slots, doctors, types, clock, minLeadMinutes } = this.deps;
    const doctor = await doctors.findById(doctorId);
    if (!doctor) throw new NotFoundError('Médecin');

    let minDuration = 0;
    if (query.appointmentTypeId) {
      const type = await types.findById(query.appointmentTypeId);
      if (!type) throw new NotFoundError('Motif');
      minDuration = type.durationMinutes;
    }

    // Patient : créneaux qui commencent après le délai minimal. Cabinet : aussi le créneau EN COURS resté
    // libre (un patient sans RDV peut y entrer), jamais un créneau terminé.
    const isPatient = role === 'patient';
    const now = clock.now();
    const earliest = isPatient ? new Date(now.getTime() + minLeadMinutes * 60_000) : null;
    const from = earliest ? new Date(Math.max(Date.parse(query.from), earliest.getTime())) : new Date(query.from);

    const to = new Date(query.to);
    const closedDays = await this.deps.closedDays(doctorId, localDate(from, doctor.timezone), localDate(to, doctor.timezone));
    const rows = await slots.listAvailable({
      doctorId,
      from,
      to,
      closed: { days: closedDays, timezone: doctor.timezone },
      onlineOnly: isPatient,
      minDurationMinutes: minDuration,
      limit: query.limit,
      endsAfter: now,
      // Place proposée à un inscrit de la liste d'attente : cachée aux autres patients le temps de la proposition.
      offersVisibleTo: isPatient ? (viewer === 'public' ? [] : await this.deps.managedPatientIds(viewer)) : null,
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

    const base = { ...input, doctorId, timezone: doctor.timezone, now: clock.now() };
    let outcome: ScheduleOutcome | undefined;
    let closed: string[] = [];
    try {
      await tx.run(async (db) => {
        // Jours fériés non travaillés et congés : aucun créneau n'y est créé.
        const closedDays = await this.deps.closedDays(doctorId, input.from, input.to, db);
        closed = closedDays;
        outcome = await slots.replaceSchedule({ ...base, closedDays }, db);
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
      // Seulement les jours cochés : un dimanche férié n'apprend rien au cabinet fermé le dimanche.
      closedDays: closed.filter((day) => input.weekdays.includes(isoWeekday(day))).sort(),
      outside: o.outside.map((a) => ({ ...a, startsAt: a.startsAt.toISOString() })),
      outsideCount: o.outsideCount,
    };
  }
}

/** Jour ISO (1 = lundi … 7 = dimanche) d'une date du cabinet AAAA-MM-JJ. */
function isoWeekday(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
}
