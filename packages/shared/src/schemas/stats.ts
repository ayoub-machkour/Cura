import { z } from "zod";
import { IsoDate, Uuid } from "../primitives";

/** Période la plus longue d'un tableau de bord : une année (bissextile comprise). */
export const STATS_MAX_DAYS = 366;

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

/** Période en jours locaux du médecin, bornes incluses. */
export const StatsQuery = z
  .object({ from: IsoDate, to: IsoDate })
  .refine((q) => q.to >= q.from, {
    message: "La fin de la période précède son début",
    path: ["to"],
  })
  .refine((q) => dayNumber(q.to) - dayNumber(q.from) < STATS_MAX_DAYS, {
    message: `Période limitée à ${STATS_MAX_DAYS} jours`,
    path: ["to"],
  });
export type StatsQuery = z.infer<typeof StatsQuery>;

const count = z.number().int().min(0);
const minutes = z.number().min(0).nullable();

export const StatsSummaryDto = z.object({
  /** Rendez-vous de la période, venues sans rendez-vous comprises. */
  total: count,
  completed: count,
  cancelledByPatient: count,
  cancelledByPractice: count,
  /** Annulations faites moins de 24 h avant l'heure du rendez-vous. */
  lateCancellations: count,
  noShow: count,
  /** Encore à venir ou en cours (pas encore honorés). */
  pending: count,
  walkIns: count,
  /** Origine des réservations (hors venues sans rendez-vous). */
  bookedFromApp: count,
  bookedAtDesk: count,
  bookedByPhone: count,
  /** Somme des tarifs des soins terminés : estimation, pas une comptabilité. */
  estimatedRevenueCents: count,
  /** Patients distincts reçus. */
  patientsSeen: count,
  /** Patients reçus pour la première fois par ce médecin. */
  newPatients: count,
  /** Attente moyenne entre l'heure due (ou l'arrivée) et l'entrée en consultation. */
  avgWaitMinutes: minutes,
  avgConsultationMinutes: minutes,
  /** Créneaux ouverts de la période et créneaux réservés. */
  slots: count,
  bookedSlots: count,
});
export type StatsSummaryDto = z.infer<typeof StatsSummaryDto>;

export const StatsDayDto = z.object({
  date: IsoDate,
  total: count,
  completed: count,
  cancelled: count,
  noShow: count,
});
export type StatsDayDto = z.infer<typeof StatsDayDto>;

export const StatsCareDto = z.object({
  appointmentTypeId: Uuid,
  label: z.string(),
  completed: count,
  revenueCents: count,
});
export type StatsCareDto = z.infer<typeof StatsCareDto>;

/** Affluence : patients reçus par jour de semaine (1 = lundi) et heure locale. */
export const StatsHourDto = z.object({
  weekday: z.number().int().min(1).max(7),
  hour: z.number().int().min(0).max(23),
  count,
});
export type StatsHourDto = z.infer<typeof StatsHourDto>;

export const DoctorStatsDto = z.object({
  from: IsoDate,
  to: IsoDate,
  timezone: z.string(),
  summary: StatsSummaryDto,
  /** Même durée, juste avant : pour comparer. */
  previous: StatsSummaryDto,
  /** Uniquement les jours qui ont au moins un rendez-vous. */
  days: z.array(StatsDayDto),
  cares: z.array(StatsCareDto),
  hours: z.array(StatsHourDto),
  /** Patients suivis (au moins un rendez-vous avec ce médecin, toutes périodes) et ceux qui ont l'application. */
  app: z.object({ patients: count, withApp: count }),
});
export type DoctorStatsDto = z.infer<typeof DoctorStatsDto>;
