import { getDisplayLocale, INTL_LOCALE } from "../i18n/locale";
/**
 * Profil santé (façon carnet de santé), renseigné par le patient ou son médecin :
 * antécédents, traitements, allergies, antécédents familiaux, opérations, vaccins,
 * habitudes de vie et mesures. Données de santé : mêmes règles d'accès et même traçabilité
 * que le profil médical (jamais le secrétariat).
 */
import { z } from "zod";
import {
  ACTIVITY_LEVELS,
  ALCOHOL_HABITS,
  CONDITION_STATUSES,
  FAMILY_RELATIVES,
  HEALTH_ENTRY_KINDS,
  LIMITS,
  TOBACCO_HABITS,
} from "../constraints";
import { IsoDate, IsoDateTime, safeText, Uuid } from "../primitives";

export const HealthEntryKind = z.enum(HEALTH_ENTRY_KINDS);
export type HealthEntryKind = z.infer<typeof HealthEntryKind>;
export const ConditionStatus = z.enum(CONDITION_STATUSES);
export type ConditionStatus = z.infer<typeof ConditionStatus>;
export const FamilyRelative = z.enum(FAMILY_RELATIVES);
export type FamilyRelative = z.infer<typeof FamilyRelative>;

const HealthLabel = z
  .string({ error: "Obligatoire" })
  .pipe(safeText(LIMITS.healthLabel.max))
  .pipe(z.string().min(LIMITS.healthLabel.min, "Obligatoire"));
const NUMBER = { error: "Saisissez un nombre" };
const Year = z
  .number(NUMBER)
  .int("Année invalide")
  .min(LIMITS.healthYear.min, "Année invalide")
  .max(LIMITS.healthYear.max, "Année invalide");
const Month = z.number().int().min(1).max(12);

/** Année (et mois) d'un événement de santé, jamais dans le futur. */
function notInFuture(
  year: number | null,
  month: number | null,
  now = new Date(),
): boolean {
  if (year === null) return true;
  const y = now.getUTCFullYear();
  return (
    year < y ||
    (year === y && (month === null || month <= now.getUTCMonth() + 1))
  );
}

/**
 * Un élément du profil. Règles propres à chaque sorte (miroir des contraintes SQL) :
 *  - antécédent médical : état obligatoire (en cours, en rémission, terminé) ;
 *  - antécédent familial : membre de la famille obligatoire ;
 *  - un mois n'a de sens qu'avec une année.
 */
export const HealthEntryRequest = z
  .object({
    kind: HealthEntryKind,
    label: HealthLabel,
    year: Year.nullable().default(null),
    month: Month.nullable().default(null),
    status: ConditionStatus.nullable().default(null),
    relative: FamilyRelative.nullable().default(null),
    detail: safeText(LIMITS.healthDetail.max)
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .default(null),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "condition" && v.status === null)
      ctx.addIssue({
        code: "custom",
        path: ["status"],
        message: "Indiquez l’état actuel",
      });
    if (v.kind !== "condition" && v.status !== null)
      ctx.addIssue({
        code: "custom",
        path: ["status"],
        message: "Réservé aux antécédents médicaux",
      });
    if (v.kind === "family_history" && v.relative === null)
      ctx.addIssue({
        code: "custom",
        path: ["relative"],
        message: "Qui est concerné ?",
      });
    if (v.kind !== "family_history" && v.relative !== null)
      ctx.addIssue({
        code: "custom",
        path: ["relative"],
        message: "Réservé aux antécédents familiaux",
      });
    if (v.month !== null && v.year === null)
      ctx.addIssue({
        code: "custom",
        path: ["year"],
        message: "Indiquez l’année",
      });
    if (!notInFuture(v.year, v.month))
      ctx.addIssue({
        code: "custom",
        path: ["year"],
        message: "La date ne peut pas être dans le futur",
      });
  });
export type HealthEntryRequest = z.infer<typeof HealthEntryRequest>;
export type HealthEntryInput = z.input<typeof HealthEntryRequest>;

export const HealthEntryDto = z.object({
  id: Uuid,
  kind: HealthEntryKind,
  label: z.string(),
  year: z.number().int().nullable(),
  month: z.number().int().nullable(),
  status: ConditionStatus.nullable(),
  relative: FamilyRelative.nullable(),
  detail: z.string().nullable(),
  updatedAt: IsoDateTime,
});
export type HealthEntryDto = z.infer<typeof HealthEntryDto>;

export const Lifestyle = z.object({
  tobacco: z.enum(TOBACCO_HABITS).nullable().default(null),
  alcohol: z.enum(ALCOHOL_HABITS).nullable().default(null),
  activity: z.enum(ACTIVITY_LEVELS).nullable().default(null),
});
export type Lifestyle = z.infer<typeof Lifestyle>;
export const LifestyleDto = Lifestyle.extend({
  updatedAt: IsoDateTime.nullable(),
});
export type LifestyleDto = z.infer<typeof LifestyleDto>;

/** Une décimale au plus (175,5 cm ; 72,3 kg), comme la colonne numeric(4,1). */
const oneDecimal = (min: number, max: number, unit: string) =>
  z
    .number(NUMBER)
    .min(min, `Entre ${String(min).replace(".", ",")} et ${max} ${unit}`)
    .max(max, `Entre ${String(min).replace(".", ",")} et ${max} ${unit}`)
    .refine(
      (v) => Math.abs(Math.round(v * 10) - v * 10) < 1e-9,
      "Une décimale au plus",
    );

export const CreateMeasurementRequest = z
  .object({
    measuredOn: IsoDate,
    heightCm: oneDecimal(LIMITS.heightCm.min, LIMITS.heightCm.max, "cm")
      .nullable()
      .default(null),
    weightKg: oneDecimal(LIMITS.weightKg.min, LIMITS.weightKg.max, "kg")
      .nullable()
      .default(null),
  })
  .refine((v) => v.heightCm !== null || v.weightKg !== null, {
    path: ["weightKg"],
    message: "Indiquez la taille, le poids ou les deux",
  })
  .refine((v) => v.measuredOn <= new Date().toISOString().slice(0, 10), {
    path: ["measuredOn"],
    message: "La date ne peut pas être dans le futur",
  });
export type CreateMeasurementRequest = z.infer<typeof CreateMeasurementRequest>;
export type CreateMeasurementInput = z.input<typeof CreateMeasurementRequest>;

export const MeasurementDto = z.object({
  id: Uuid,
  measuredOn: IsoDate,
  heightCm: z.number().nullable(),
  weightKg: z.number().nullable(),
});
export type MeasurementDto = z.infer<typeof MeasurementDto>;

/** Tout le profil santé d'un patient, en une lecture. Mesures : les plus récentes d'abord. */
export const HealthProfileDto = z.object({
  patientId: Uuid,
  entries: z.array(HealthEntryDto),
  lifestyle: LifestyleDto,
  measurements: z.array(MeasurementDto),
});
export type HealthProfileDto = z.infer<typeof HealthProfileDto>;

export const HealthEntryParams = z.object({ id: Uuid, entryId: Uuid });
export const MeasurementParams = z.object({ id: Uuid, measurementId: Uuid });

/** Indice de masse corporelle (poids / taille²), arrondi à une décimale ; null si une mesure manque. */
export function bodyMassIndex(
  heightCm: number | null,
  weightKg: number | null,
): number | null {
  if (!heightCm || !weightKg) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

/** « mars 2019 », « 2019 », ou null. */
export function formatHealthDate(
  year: number | null,
  month: number | null,
): string | null {
  if (year === null) return null;
  if (month === null) return String(year);
  return `${new Intl.DateTimeFormat(INTL_LOCALE[getDisplayLocale()], { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 15)))} ${year}`;
}
