/**
 * Équipe du cabinet : un médecin TITULAIRE, et des accès DATÉS pour un remplaçant ou un stagiaire.
 * Hors de sa période, un remplaçant ou un stagiaire ne peut plus se connecter.
 */
import { z } from "zod";
import { ACTIVITY_ACTIONS, LIMITS, PATTERNS } from "../constraints";
import {
  Email,
  IsoDate,
  IsoDateTime,
  PaginationQuery,
  Password,
  PersonName,
  Uuid,
} from "../primitives";

export const PracticeAccessKind = z.enum(["replacement", "intern"]);
export type PracticeAccessKind = z.infer<typeof PracticeAccessKind>;

/** Période d'accès en jours du cabinet, bornes incluses, un an au plus. */
const Period = z
  .object({ startsOn: IsoDate, endsOn: IsoDate })
  .refine((p) => p.endsOn >= p.startsOn, {
    error: "La fin doit être le même jour ou après le début",
    path: ["endsOn"],
  })
  .refine(
    (p) => (Date.parse(p.endsOn) - Date.parse(p.startsOn)) / 86_400_000 <= 366,
    {
      error: "Un accès temporaire dure un an au plus (renouvelable)",
      path: ["endsOn"],
    },
  );

const Person = z.object({
  firstName: PersonName,
  lastName: PersonName,
  email: Email,
  password: Password,
});

/** Remplaçant : médecin à part entière (n° d'inscription), sur l'agenda du titulaire pendant sa période. */
export const CreateReplacementRequest = Person.extend({
  specialty: z
    .string()
    .trim()
    .min(LIMITS.specialty.min)
    .max(LIMITS.specialty.max)
    .regex(PATTERNS.personName.js, "Caractères non autorisés"),
  registrationNumber: z
    .string()
    .trim()
    .min(LIMITS.registrationNumber.min)
    .max(LIMITS.registrationNumber.max)
    .regex(PATTERNS.registrationNumber.js),
  startsOn: IsoDate,
  endsOn: IsoDate,
}).and(Period);
export type CreateReplacementRequest = z.infer<typeof CreateReplacementRequest>;

/** Stagiaire : lecture seule de l'agenda, de la file et des dossiers (ne modifie ni ne supprime rien). */
export const CreateInternRequest = Person.extend({
  startsOn: IsoDate,
  endsOn: IsoDate,
}).and(Period);
export type CreateInternRequest = z.infer<typeof CreateInternRequest>;

/**
 * Secrétaire permanente, créée par le médecin titulaire. Le mot de passe donné est TEMPORAIRE :
 * elle choisit le sien à sa première connexion.
 */
export const CreateSecretaryRequest = Person;
export type CreateSecretaryRequest = z.infer<typeof CreateSecretaryRequest>;

/** Mot de passe oublié : le médecin en donne un nouveau, temporaire (sessions coupées). */
export const ResetStaffPasswordRequest = z.object({ password: Password });
export type ResetStaffPasswordRequest = z.infer<
  typeof ResetStaffPasswordRequest
>;

/** Prolonger ou raccourcir une période. */
export const UpdatePracticeAccessRequest = Period;
export type UpdatePracticeAccessRequest = z.infer<
  typeof UpdatePracticeAccessRequest
>;

export const PracticeAccessStatus = z.enum(["upcoming", "active", "ended"]);

export const PracticeAccessDto = z.object({
  id: Uuid,
  userId: Uuid,
  kind: PracticeAccessKind,
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  startsOn: IsoDate,
  endsOn: IsoDate,
  /** Mis fin à l'accès avant sa date (révocation). */
  revokedAt: IsoDateTime.nullable(),
  status: PracticeAccessStatus,
});
export type PracticeAccessDto = z.infer<typeof PracticeAccessDto>;

export const TeamDto = z.object({
  titular: z
    .object({
      id: Uuid,
      firstName: z.string(),
      lastName: z.string(),
      specialty: z.string(),
    })
    .nullable(),
  /** Accès en cours et à venir d'abord, puis les terminés (récents), bornés. */
  accesses: z.array(PracticeAccessDto),
  /** Secrétariat permanent (comptes créés par le médecin titulaire dans « Équipe ») : son journal d'activité est consultable. */
  secretaries: z.array(
    z.object({
      userId: Uuid,
      email: z.string(),
      /** Nom (absent pour un ancien compte créé sans nom). */
      firstName: z.string().nullable(),
      lastName: z.string().nullable(),
      isActive: z.boolean(),
      lastLoginAt: IsoDateTime.nullable(),
      /** Mot de passe temporaire pas encore remplacé par le sien. */
      mustChangePassword: z.boolean(),
    }),
  ),
});
export type TeamDto = z.infer<typeof TeamDto>;

export const ActivityAction = z.enum(ACTIVITY_ACTIONS);
export type ActivityAction = z.infer<typeof ActivityAction>;

/**
 * Une action d'un membre du cabinet. « asReplacement » : faite par un remplaçant pendant sa période,
 * sur l'agenda du titulaire (traçabilité : ce que le remplaçant a fait reste distinct).
 */
export const ActivityDto = z.object({
  id: Uuid,
  at: IsoDateTime,
  action: ActivityAction,
  asReplacement: z.boolean(),
  /** Dossier concerné (nom affiché) ; null pour une action hors dossier (soins, tarifs). */
  patient: z
    .object({ id: Uuid, firstName: z.string(), lastName: z.string() })
    .nullable(),
});
export type ActivityDto = z.infer<typeof ActivityDto>;

export const ListActivityQuery = PaginationQuery;
export type ListActivityQuery = z.infer<typeof ListActivityQuery>;
