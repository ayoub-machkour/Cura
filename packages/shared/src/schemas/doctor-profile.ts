/**
 * Profil public du médecin et de son cabinet : présentation, langues, couvertures acceptées,
 * diplômes et expériences, adresse et position exacte (itinéraire Google Maps / Waze).
 *
 * Informations FACTUELLES uniquement (code de déontologie : pas de publicité) : ni avis, ni note.
 * Rempli par le médecin titulaire (ou l'administrateur) ; lisible par tous, même sans compte.
 */
import { z } from "zod";
import {
  CREDENTIAL_KINDS,
  DOCTOR_LANGUAGES,
  INSURANCES,
  LIMITS,
} from "../constraints";
import { IsoDateTime, PhoneE164, safeText, Uuid } from "../primitives";

const Year = z
  .number({ error: "Saisissez une année" })
  .int("Année invalide")
  .min(LIMITS.credentialYear.min, "Année invalide")
  .max(LIMITS.credentialYear.max, "Année invalide");

/** Texte facultatif : vide → null. */
const optionalText = (max: number) =>
  z
    .string()
    .pipe(safeText(max))
    .transform((v) => (v === "" ? null : v))
    .nullable();

const requiredText = (min: number, max: number) =>
  z
    .string({ error: "Obligatoire" })
    .pipe(safeText(max))
    .pipe(z.string().min(min, "Trop court"));

export const DoctorCredential = z
  .object({
    kind: z.enum(CREDENTIAL_KINDS),
    /** « Doctorat en médecine », « Médecin urgentiste »… */
    title: requiredText(LIMITS.credentialTitle.min, LIMITS.credentialTitle.max),
    /** « Faculté de médecine de Rabat », « CHU Ibn Rochd »… */
    institution: optionalText(LIMITS.credentialInstitution.max),
    startYear: Year.nullable(),
    /** Expérience en cours : null. Diplôme : l'année d'obtention est startYear. */
    endYear: Year.nullable(),
  })
  .refine(
    (c) =>
      c.startYear === null || c.endYear === null || c.endYear >= c.startYear,
    { error: "L’année de fin précède l’année de début", path: ["endYear"] },
  );
export type DoctorCredential = z.infer<typeof DoctorCredential>;

/** Position exacte du cabinet (degrés décimaux, 6 décimales : environ 10 cm). */
export const GeoPoint = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type GeoPoint = z.infer<typeof GeoPoint>;

export const CabinetInfo = z
  .object({
    address: optionalText(LIMITS.cabinetAddress.max).refine(
      (v) => v === null || v.length >= LIMITS.cabinetAddress.min,
      { error: "Adresse trop courte" },
    ),
    city: optionalText(LIMITS.cabinetCity.max).refine(
      (v) => v === null || v.length >= LIMITS.cabinetCity.min,
      { error: "Ville trop courte" },
    ),
    /** « 3e étage, porte de gauche », « parking dans la cour »… */
    accessInfo: optionalText(LIMITS.cabinetAccessInfo.max),
    phone: PhoneE164.nullable(),
    location: GeoPoint.nullable(),
  })
  .strict();
export type CabinetInfo = z.infer<typeof CabinetInfo>;

export const UpdateDoctorProfileRequest = z
  .object({
    bio: optionalText(LIMITS.doctorBio.max),
    languages: z
      .array(z.enum(DOCTOR_LANGUAGES))
      .max(DOCTOR_LANGUAGES.length)
      .refine((l) => new Set(l).size === l.length, { error: "Doublon" }),
    insurances: z
      .array(z.enum(INSURANCES))
      .max(INSURANCES.length)
      .refine((l) => new Set(l).size === l.length, { error: "Doublon" }),
    credentials: z
      .array(DoctorCredential)
      .max(
        LIMITS.credentialsPerDoctor,
        `${LIMITS.credentialsPerDoctor} éléments au plus`,
      ),
    cabinet: CabinetInfo,
  })
  .strict();
export type UpdateDoctorProfileRequest = z.infer<
  typeof UpdateDoctorProfileRequest
>;

export const DoctorProfileDto = z.object({
  doctorId: Uuid,
  firstName: z.string(),
  lastName: z.string(),
  specialty: z.string(),
  bio: z.string().nullable(),
  languages: z.array(z.enum(DOCTOR_LANGUAGES)),
  insurances: z.array(z.enum(INSURANCES)),
  credentials: z.array(
    z.object({
      kind: z.enum(CREDENTIAL_KINDS),
      title: z.string(),
      institution: z.string().nullable(),
      startYear: z.number().int().nullable(),
      endYear: z.number().int().nullable(),
    }),
  ),
  cabinet: z.object({
    address: z.string().nullable(),
    city: z.string().nullable(),
    accessInfo: z.string().nullable(),
    phone: z.string().nullable(),
    location: GeoPoint.nullable(),
  }),
  /** Jamais rempli : null (le patient voit alors seulement le nom et la spécialité). */
  updatedAt: IsoDateTime.nullable(),
});
export type DoctorProfileDto = z.infer<typeof DoctorProfileDto>;
