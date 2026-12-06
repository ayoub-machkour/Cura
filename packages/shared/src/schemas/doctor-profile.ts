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

/** Champ facultatif : vide ou absent (formulaire) → null, comme l'API le renvoie. */
const orNull = <T extends z.ZodType>(schema: T) =>
  schema
    .nullish()
    .transform((v): z.output<T> | null => (v === undefined ? null : v));

/** Année en cours : une année de diplôme ou d'expérience ne peut pas être dans le futur. */
export const currentYear = () => new Date().getFullYear();

const Year = orNull(
  z
    .number({ error: "Saisissez une année" })
    .int("Année invalide")
    .min(
      LIMITS.credentialYear.min,
      `Année trop ancienne (${LIMITS.credentialYear.min} au plus tôt)`,
    )
    .refine((y) => y <= currentYear(), {
      error: () => `Année dans le futur (${currentYear()} au plus tard)`,
    }),
);

/**
 * Contenu des textes du profil (lu par les patients) :
 * - de vrais mots (au moins 2 lettres), pas « 1234 » ni « !!!! » ;
 * - pas de caractère répété 5 fois de suite (« aaaaa », « ----- ») ;
 * - pas de lien ni d'email : profil factuel, sans publicité (déontologie), et pas d'hameçonnage.
 */
const LETTER = /\p{L}/gu;
const REPEATED = /(.)\1{4,}/u;
const LINK = /(https?:\/\/|www\.|[^\s@]+@[^\s@]+\.[a-z]{2,})/iu;
const content = (v: string | null, ctx: z.RefinementCtx) => {
  if (v === null) return;
  if ((v.match(LETTER) ?? []).length < 2)
    ctx.addIssue({ code: "custom", message: "Écrivez un texte (des lettres)" });
  else if (REPEATED.test(v))
    ctx.addIssue({ code: "custom", message: "Caractère répété trop de fois" });
  else if (LINK.test(v))
    ctx.addIssue({ code: "custom", message: "Pas de lien ni d’adresse email" });
};
/** Nom de ville : lettres, espaces, tirets, apostrophes et points (« Aït Melloul », « Sidi-Bennour »). */
const CITY = /^[\p{L}\p{M}\s'’.-]+$/u;

const optionalText = (max: number) =>
  orNull(
    z
      .string()
      .pipe(safeText(max))
      .transform((v) => (v === "" ? null : v))
      .superRefine(content),
  );

const requiredText = (min: number, max: number) =>
  z
    .string({ error: "Obligatoire" })
    .pipe(safeText(max))
    .pipe(z.string().min(min, "Trop court"))
    .superRefine(content);

export const DoctorCredential = z
  .object({
    kind: z.enum(CREDENTIAL_KINDS),
    /** « Doctorat en médecine », « Médecin urgentiste »… */
    title: requiredText(LIMITS.credentialTitle.min, LIMITS.credentialTitle.max),
    /** « Faculté de médecine de Rabat », « CHU Ibn Rochd »… */
    institution: optionalText(LIMITS.credentialInstitution.max),
    startYear: Year,
    /** Expérience en cours : null. Diplôme : l'année d'obtention est startYear. */
    endYear: Year,
  })
  .refine(
    (c) =>
      c.startYear === null || c.endYear === null || c.endYear >= c.startYear,
    { error: "L’année de fin précède l’année de début", path: ["endYear"] },
  )
  .refine((c) => c.kind !== "experience" || c.startYear !== null, {
    error: "Indiquez l’année de début",
    path: ["startYear"],
  })
  .refine((c) => c.kind !== "diploma" || c.endYear === null, {
    error: "Un diplôme n’a qu’une année d’obtention",
    path: ["endYear"],
  });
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
    city: optionalText(LIMITS.cabinetCity.max)
      .refine((v) => v === null || v.length >= LIMITS.cabinetCity.min, {
        error: "Ville trop courte",
      })
      .refine((v) => v === null || CITY.test(v), {
        error: "Nom de ville : lettres uniquement",
      }),
    /** « 3e étage, porte de gauche », « parking dans la cour »… */
    accessInfo: optionalText(LIMITS.cabinetAccessInfo.max),
    phone: orNull(PhoneE164),
    location: orNull(GeoPoint),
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

/** Lien de partage Google Maps collé par le médecin (lien court compris) : la position est lue par l'API. */
export const LocationFromLinkRequest = z.object({
  url: z.string().trim().min(1).max(2000),
});
export type LocationFromLinkRequest = z.infer<typeof LocationFromLinkRequest>;
export const LocationFromLinkResponse = z.object({
  /** null : lien étranger à Google Maps, injoignable, ou sans position. */
  location: GeoPoint.nullable(),
});
export type LocationFromLinkResponse = z.infer<typeof LocationFromLinkResponse>;
