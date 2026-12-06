import { z } from "zod";
import { IsoDate, IsoDateTime, Uuid } from "../primitives";

/**
 * Jours de fermeture du cabinet : jours fériés marocains (fermés par défaut, calculés par l'API) et
 * périodes de congé ou d'absence du médecin. Un jour fermé n'a aucun créneau proposé.
 */
export const CLOSURE_REASONS = [
  "leave",
  "training",
  "unavailable",
  "holiday",
  "other",
] as const;
export type ClosureReason = (typeof CLOSURE_REASONS)[number];

/** Jours fériés marocains. Les fêtes religieuses suivent la lune : leur date est estimée. */
export const HOLIDAY_KEYS = [
  "new_year",
  "independence_manifesto",
  "amazigh_new_year",
  "labour_day",
  "throne_day",
  "oued_eddahab",
  "revolution_day",
  "youth_day",
  "unity_day",
  "green_march",
  "independence_day",
  "eid_al_fitr",
  "eid_al_adha",
  "islamic_new_year",
  "mawlid",
] as const;
export type HolidayKey = (typeof HOLIDAY_KEYS)[number];

/** Une période de fermeture dure au plus un an. */
export const MAX_CLOSURE_DAYS = 366;

export const CreateClosureRequest = z
  .object({
    from: IsoDate,
    to: IsoDate,
    reason: z.enum(CLOSURE_REASONS),
    note: z
      .string()
      .trim()
      .max(200)
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .default(null),
  })
  .refine((v) => v.from <= v.to, {
    error: "La date de fin doit être postérieure ou égale à la date de début",
    path: ["to"],
  })
  .refine(
    (v) =>
      (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= MAX_CLOSURE_DAYS,
    { error: `Période limitée à ${MAX_CLOSURE_DAYS} jours`, path: ["to"] },
  );
export type CreateClosureRequest = z.input<typeof CreateClosureRequest>;

/** Rendez-vous pris pendant une fermeture : à déplacer ou à annuler (le patient est alors prévenu). */
export const AppointmentInClosure = z.object({
  appointmentId: Uuid,
  startsAt: IsoDateTime,
  patientFirstName: z.string(),
  patientLastName: z.string(),
});
export type AppointmentInClosure = z.infer<typeof AppointmentInClosure>;

export const ClosureDto = z.object({
  id: Uuid,
  from: IsoDate,
  to: IsoDate,
  reason: z.enum(CLOSURE_REASONS),
  note: z.string().nullable(),
  appointments: z.array(AppointmentInClosure),
});
export type ClosureDto = z.infer<typeof ClosureDto>;

export const CreateClosureResponse = z.object({
  closure: ClosureDto,
  /** Créneaux libres retirés de la période. */
  removedSlots: z.number().int(),
});
export type CreateClosureResponse = z.infer<typeof CreateClosureResponse>;

export const HolidayDto = z.object({
  date: IsoDate,
  key: z.enum(HOLIDAY_KEYS),
  /** Fête religieuse : date estimée (observation de la lune), à confirmer. */
  estimated: z.boolean(),
  /** true : le cabinet travaille quand même ce jour-là. */
  open: z.boolean(),
  appointments: z.array(AppointmentInClosure),
});
export type HolidayDto = z.infer<typeof HolidayDto>;

export const ClosuresOverviewDto = z.object({
  /** Jours fériés des 12 prochains mois. */
  holidays: z.array(HolidayDto),
  /** Congés et absences en cours ou à venir. */
  closures: z.array(ClosureDto),
});
export type ClosuresOverviewDto = z.infer<typeof ClosuresOverviewDto>;

export const SetHolidayOpenRequest = z.object({ open: z.boolean() });
export type SetHolidayOpenRequest = z.infer<typeof SetHolidayOpenRequest>;

export const HolidayParams = z.object({ doctorId: Uuid, date: IsoDate });

export const ClosureParams = z.object({ doctorId: Uuid, id: Uuid });

/** Annule les rendez-vous pris sur des jours fermés de cette période ; chaque patient est prévenu. */
export const CancelClosedAppointmentsRequest = z.object({
  from: IsoDate,
  to: IsoDate,
});
export const CancelClosedAppointmentsResponse = z.object({
  cancelled: z.number().int(),
});
export type CancelClosedAppointmentsResponse = z.infer<
  typeof CancelClosedAppointmentsResponse
>;
