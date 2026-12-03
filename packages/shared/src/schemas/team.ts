/**
 * Équipe du cabinet : un médecin TITULAIRE, et des accès DATÉS pour un remplaçant ou un stagiaire.
 * Hors de sa période, un remplaçant ou un stagiaire ne peut plus se connecter.
 */
import { z } from 'zod';
import { LIMITS, PATTERNS } from '../constraints';
import { Email, IsoDate, IsoDateTime, Password, PersonName, Uuid } from '../primitives';

export const PracticeAccessKind = z.enum(['replacement', 'intern']);
export type PracticeAccessKind = z.infer<typeof PracticeAccessKind>;

/** Période d'accès en jours du cabinet, bornes incluses, un an au plus. */
const Period = z
  .object({ startsOn: IsoDate, endsOn: IsoDate })
  .refine((p) => p.endsOn >= p.startsOn, { error: 'La fin doit être le même jour ou après le début', path: ['endsOn'] })
  .refine((p) => (Date.parse(p.endsOn) - Date.parse(p.startsOn)) / 86_400_000 <= 366, {
    error: 'Un accès temporaire dure un an au plus (renouvelable)',
    path: ['endsOn'],
  });

const Person = z.object({ firstName: PersonName, lastName: PersonName, email: Email, password: Password });

/** Remplaçant : médecin à part entière (n° d'inscription), sur l'agenda du titulaire pendant sa période. */
export const CreateReplacementRequest = Person.extend({
  specialty: z.string().trim().min(LIMITS.specialty.min).max(LIMITS.specialty.max).regex(PATTERNS.personName.js, 'Caractères non autorisés'),
  registrationNumber: z.string().trim().min(LIMITS.registrationNumber.min).max(LIMITS.registrationNumber.max).regex(PATTERNS.registrationNumber.js),
  startsOn: IsoDate,
  endsOn: IsoDate,
}).and(Period);
export type CreateReplacementRequest = z.infer<typeof CreateReplacementRequest>;

/** Stagiaire : lecture seule de l'agenda, de la file et des dossiers (ne modifie ni ne supprime rien). */
export const CreateInternRequest = Person.extend({ startsOn: IsoDate, endsOn: IsoDate }).and(Period);
export type CreateInternRequest = z.infer<typeof CreateInternRequest>;

/** Prolonger ou raccourcir une période. */
export const UpdatePracticeAccessRequest = Period;
export type UpdatePracticeAccessRequest = z.infer<typeof UpdatePracticeAccessRequest>;

export const PracticeAccessStatus = z.enum(['upcoming', 'active', 'ended']);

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
  titular: z.object({ id: Uuid, firstName: z.string(), lastName: z.string(), specialty: z.string() }).nullable(),
  /** Accès en cours et à venir d'abord, puis les terminés (récents), bornés. */
  accesses: z.array(PracticeAccessDto),
});
export type TeamDto = z.infer<typeof TeamDto>;
