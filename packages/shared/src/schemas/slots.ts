import { z } from "zod";
import { LIMITS, PATTERNS } from "../constraints";
import {
  IsoDate,
  IsoDateTime,
  page,
  PaginationQuery,
  Uuid,
} from "../primitives";

export const SlotDto = z.object({
  id: Uuid,
  doctorId: Uuid,
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
});
export type SlotDto = z.infer<typeof SlotDto>;

export const SlotPage = page(SlotDto);

export const DoctorParams = z.object({ doctorId: Uuid });

export const ListAvailableSlotsQuery = PaginationQuery.extend({
  from: IsoDateTime,
  to: IsoDateTime,
  appointmentTypeId: Uuid.optional(),
}).refine((q) => q.from < q.to, {
  error: "`from` doit précéder `to`",
  path: ["to"],
});
export type ListAvailableSlotsQuery = z.infer<typeof ListAvailableSlotsQuery>;

const LocalTime = z
  .string()
  .regex(PATTERNS.localTime.js, "Format HH:MM attendu");
const toMinutes = (t: string) =>
  Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Une plage horaire de la journée (heures du cabinet), ex. le matin 09:00 à 12:00. */
export const TimeRange = z.object({ start: LocalTime, end: LocalTime });
export type TimeRange = z.infer<typeof TimeRange>;

/** Au plus 4 plages par jour (matin, après-midi, soirée…). */
export const MAX_TIME_RANGES = 4;

/**
 * Horaires d'un médecin sur une période, dans SON fuseau horaire. Ils REMPLACENT ceux qui
 * existaient sur la période : les créneaux libres hors de ces horaires sont retirés (jours non
 * cochés compris), ceux qui manquent sont créés. Un créneau qui porte un rendez-vous n'est
 * jamais supprimé : il est signalé s'il sort des nouveaux horaires.
 * `dryRun` : calcule le résultat sans rien enregistrer (aperçu avant confirmation).
 */
export const GenerateSlotsRequest = z
  .object({
    from: IsoDate,
    to: IsoDate,
    /** 1 = lundi … 7 = dimanche (ISO 8601). */
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    ranges: z
      .array(TimeRange)
      .min(1, "Ajoutez au moins une plage horaire")
      .max(MAX_TIME_RANGES, `${MAX_TIME_RANGES} plages au plus`),
    slotMinutes: z
      .number()
      .int()
      .min(LIMITS.slotDurationMinutes.min)
      .max(LIMITS.slotDurationMinutes.max),
    onlineBookable: z.boolean().default(true),
    dryRun: z.boolean().default(false),
  })
  .refine((v) => v.from <= v.to, {
    error: "La date de fin doit être postérieure ou égale à la date de début",
    path: ["to"],
  })
  .refine(
    (v) =>
      (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <=
      LIMITS.slotGenerationMaxDays,
    {
      error: `Période limitée à ${LIMITS.slotGenerationMaxDays} jours`,
      path: ["to"],
    },
  )
  .superRefine((v, ctx) => {
    v.ranges.forEach((r, i) => {
      if (toMinutes(r.end) - toMinutes(r.start) < v.slotMinutes)
        ctx.addIssue({
          code: "custom",
          message: "La plage doit contenir au moins un créneau",
          path: ["ranges", i, "end"],
        });
      const previous = v.ranges[i - 1];
      if (previous && toMinutes(r.start) < toMinutes(previous.end))
        ctx.addIssue({
          code: "custom",
          message: "Les plages doivent se suivre sans se chevaucher",
          path: ["ranges", i, "start"],
        });
    });
  });
export type GenerateSlotsRequest = z.input<typeof GenerateSlotsRequest>;

/** Rendez-vous dont le créneau sort des nouveaux horaires : à déplacer ou à prévenir. */
export const OutsideAppointment = z.object({
  appointmentId: Uuid,
  startsAt: IsoDateTime,
  patientFirstName: z.string(),
  patientLastName: z.string(),
});
export type OutsideAppointment = z.infer<typeof OutsideAppointment>;

export const GenerateSlotsResponse = z.object({
  /** true : simple aperçu, rien n'a été enregistré. */
  dryRun: z.boolean(),
  created: z.number().int(),
  /** Créneaux libres retirés (hors des nouveaux horaires ou jours non cochés). */
  removed: z.number().int(),
  /** Créneaux déjà conformes aux nouveaux horaires. */
  unchanged: z.number().int(),
  /** Créneaux impossibles à créer : ils chevaucheraient un créneau qui porte un rendez-vous. */
  skipped: z.number().int(),
  /** Jours où au moins un créneau est créé (date du cabinet). */
  createdDays: z.array(IsoDate),
  /** Rendez-vous gardés hors des nouveaux horaires (au plus 50 listés). */
  outside: z.array(OutsideAppointment),
  outsideCount: z.number().int(),
});
export type GenerateSlotsResponse = z.infer<typeof GenerateSlotsResponse>;

/** Vue d'ensemble : créneaux ouverts par jour, sur une période (heures du cabinet). */
export const SlotSummaryQuery = z
  .object({ from: IsoDate, to: IsoDate })
  .refine((v) => v.from <= v.to, { error: "Période invalide", path: ["to"] })
  .refine(
    (v) =>
      (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <=
      LIMITS.slotGenerationMaxDays,
    { error: "Période trop longue", path: ["to"] },
  );
export type SlotSummaryQuery = z.infer<typeof SlotSummaryQuery>;

export const SlotDaySummary = z.object({
  date: IsoDate,
  /** Créneaux du jour (hors créneaux bloqués). */
  slots: z.number().int(),
  /** Dont réservés (rendez-vous actif). */
  booked: z.number().int(),
  /** Plages réelles du jour : créneaux qui se suivent, regroupés (HH:MM, heure du cabinet). */
  ranges: z.array(z.object({ start: z.string(), end: z.string() })),
});
export type SlotDaySummary = z.infer<typeof SlotDaySummary>;
export const SlotSummaryDto = z.object({ days: z.array(SlotDaySummary) });
export type SlotSummaryDto = z.infer<typeof SlotSummaryDto>;
