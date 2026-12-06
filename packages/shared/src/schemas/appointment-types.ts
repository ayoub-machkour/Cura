import { z } from "zod";
import { LIMITS, PATTERNS } from "../constraints";
import {
  HexColor,
  page,
  PaginationQuery,
  PriceCents,
  safeText,
  Uuid,
} from "../primitives";

const Duration = z
  .number()
  .int()
  .min(LIMITS.appointmentDurationMinutes.min)
  .max(LIMITS.appointmentDurationMinutes.max)
  .refine((n) => n % LIMITS.appointmentDurationMinutes.step === 0, {
    error: `Durée multiple de ${LIMITS.appointmentDurationMinutes.step} minutes attendue`,
  });

/** Nom d'un soin : 2 à 60 caractères, au moins une lettre. */
const CareLabel = safeText(LIMITS.appointmentTypeLabel.max).pipe(
  z
    .string()
    .min(LIMITS.appointmentTypeLabel.min)
    .regex(PATTERNS.hasLetter.js, "Le nom doit contenir des lettres"),
);

export const CreateAppointmentTypeRequest = z.object({
  /** Identifiant technique interne. Facultatif : généré à partir du nom s'il est absent. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PATTERNS.appointmentTypeCode.js, "Code en MAJUSCULES, chiffres, _")
    .optional(),
  label: CareLabel,
  durationMinutes: Duration,
  colorHex: HexColor,
  bookableOnline: z.boolean().default(true),
  defaultPriceCents: PriceCents.default(0),
  /** Soin propre à un médecin (son prix). Absent = motif commun au cabinet. Imposé pour un médecin connecté. */
  doctorId: Uuid.optional(),
});
export type CreateAppointmentTypeRequest = z.infer<
  typeof CreateAppointmentTypeRequest
>;

export const UpdateAppointmentTypeRequest = z
  .object({
    label: CareLabel,
    durationMinutes: Duration,
    colorHex: HexColor,
    bookableOnline: z.boolean(),
    defaultPriceCents: PriceCents,
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    error: "Aucun champ à modifier",
  });
export type UpdateAppointmentTypeRequest = z.infer<
  typeof UpdateAppointmentTypeRequest
>;

export const AppointmentTypeDto = z.object({
  id: Uuid,
  code: z.string(),
  label: z.string(),
  durationMinutes: z.number().int(),
  colorHex: z.string(),
  bookableOnline: z.boolean(),
  defaultPriceCents: z.number().int(),
  isActive: z.boolean(),
  /** null = motif commun au cabinet. */
  doctorId: Uuid.nullable(),
});
export type AppointmentTypeDto = z.infer<typeof AppointmentTypeDto>;

/** Paginé : motifs communs du cabinet d'abord, puis soins du médecin, par libellé. */
export const AppointmentTypePage = page(AppointmentTypeDto);

/** Soins proposés par un médecin (ses soins + les motifs communs). */
export const ListAppointmentTypesQuery = PaginationQuery.extend({
  doctorId: Uuid.optional(),
});
export type ListAppointmentTypesQuery = z.infer<
  typeof ListAppointmentTypesQuery
>;
