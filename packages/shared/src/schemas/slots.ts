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

/** Génère les créneaux d'un médecin sur une période, dans SON fuseau horaire. */
export const GenerateSlotsRequest = z
  .object({
    from: IsoDate,
    to: IsoDate,
    /** 1 = lundi … 7 = dimanche (ISO 8601). */
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    dayStart: LocalTime,
    dayEnd: LocalTime,
    slotMinutes: z
      .number()
      .int()
      .min(LIMITS.slotDurationMinutes.min)
      .max(LIMITS.slotDurationMinutes.max),
    onlineBookable: z.boolean().default(true),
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
  .refine((v) => toMinutes(v.dayEnd) - toMinutes(v.dayStart) >= v.slotMinutes, {
    error: "La plage horaire doit contenir au moins un créneau",
    path: ["dayEnd"],
  });
export type GenerateSlotsRequest = z.infer<typeof GenerateSlotsRequest>;

export const GenerateSlotsResponse = z.object({
  created: z.number().int(),
  /** Créneaux demandés qui existaient déjà (ou chevauchaient un créneau existant) : conservés tels quels. */
  alreadyOpen: z.number().int(),
  /** Jours où au moins un créneau a été créé (date du cabinet). */
  createdDays: z.array(IsoDate),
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
  /** Début du premier et fin du dernier créneau (HH:MM, heure du cabinet). */
  firstStart: z.string(),
  lastEnd: z.string(),
});
export type SlotDaySummary = z.infer<typeof SlotDaySummary>;
export const SlotSummaryDto = z.object({ days: z.array(SlotDaySummary) });
export type SlotSummaryDto = z.infer<typeof SlotSummaryDto>;
