/**
 * Activation d'un compte mobile pour un patient DÉJÀ connu du cabinet.
 * Le cabinet génère un code à usage unique ; le patient le saisit avec sa date de
 * naissance dans l'app, et retrouve tout son historique.
 */
import { z } from "zod";
import { FAMILY_RELATIONSHIPS, STAFF_ROLES } from "../constraints";
import { BirthDate, Email, IsoDateTime, Password, Uuid } from "../primitives";

/** Alphabet sans caractères ambigus (pas de 0/O, 1/I/L) : lisible à l'oral et à l'écrit. */
export const INVITATION_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const INVITATION_CODE_LENGTH = 8;
const CODE_PATTERN = new RegExp(
  `^[${INVITATION_ALPHABET}]{${INVITATION_CODE_LENGTH}}$`,
);

/**
 * Saisie du code au fil de la frappe : majuscules, caractères hors alphabet retirés, tiret ajouté
 * tout seul après 4 caractères (« k7qm4x » → « K7QM-4X »). Le patient n'a jamais à taper le tiret.
 */
export function maskInvitationCode(raw: string): string {
  const half = INVITATION_CODE_LENGTH / 2;
  const chars = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, INVITATION_CODE_LENGTH);
  return chars.length > half
    ? `${chars.slice(0, half)}-${chars.slice(half)}`
    : chars;
}

/** Accepte « k7qm-4xrp », « K7QM 4XRP »… et normalise en « K7QM4XRP ». */
export const InvitationCode = z
  .string()
  .max(32)
  .transform((v) => v.toUpperCase().replace(/[\s-]/g, ""))
  .pipe(z.string().regex(CODE_PATTERN, "Code d’activation invalide"));

export const InvitationResponse = z.object({
  /** Affiché UNE seule fois : il n'est stocké que haché. Format XXXX-XXXX. */
  code: z.string(),
  expiresAt: IsoDateTime,
});
export type InvitationResponse = z.infer<typeof InvitationResponse>;

export const ClaimAccountRequest = z.object({
  code: InvitationCode,
  birthDate: BirthDate,
  email: Email,
  password: Password,
});
export type ClaimAccountRequest = z.infer<typeof ClaimAccountRequest>;

/**
 * Email partiellement masqué (« am***@gmail.com ») : assez pour que le patient reconnaisse
 * (ou non) une adresse, sans l'exposer en entier.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  const local = email.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length - 1) || 1)}***${email.slice(at)}`;
}

/** Membre du personnel qui a généré un code (nom, ou email à défaut) et son rôle. */
export const CodeIssuer = z.object({
  label: z.string(),
  role: z.enum(STAFF_ROLES),
});
export type CodeIssuer = z.infer<typeof CodeIssuer>;

/**
 * Qui accède au dossier depuis l'application : le compte du patient lui-même, ou le compte
 * famille d'un proche. Avec le code utilisé (généré par qui, quand) : un accès obtenu par un
 * membre du personnel avec son propre email se voit ici.
 */
export const AppAccessEntry = z.object({
  userId: Uuid,
  kind: z.enum(["own_account", "family"]),
  /** Email masqué du compte. */
  email: z.string(),
  /** Lien de parenté (accès famille uniquement). */
  relationship: z.enum(FAMILY_RELATIONSHIPS).nullable(),
  since: IsoDateTime,
  lastLoginAt: IsoDateTime.nullable(),
  /** Bloqué par le cabinet (abus) : ne peut plus se connecter ; motif visible du cabinet. */
  blocked: z.object({ at: IsoDateTime, reason: z.string() }).nullable(),
  /** null : accès sans code (ex. dossier créé par le proche lui-même dans l'application). */
  code: z
    .object({ issuedBy: CodeIssuer.nullable(), issuedAt: IsoDateTime })
    .nullable(),
});
export type AppAccessEntry = z.infer<typeof AppAccessEntry>;

export const AppAccessDto = z.object({
  entries: z.array(AppAccessEntry),
  /** Code généré, pas encore utilisé ni expiré. */
  pendingCode: z
    .object({
      issuedBy: CodeIssuer.nullable(),
      issuedAt: IsoDateTime,
      expiresAt: IsoDateTime,
    })
    .nullable(),
});
export type AppAccessDto = z.infer<typeof AppAccessDto>;

export const AppAccessParams = z.object({ id: Uuid, userId: Uuid });

/**
 * Bloquer un compte de l'application (abus : images illicites, fichiers sans rapport…). Le motif
 * est noté pour le cabinet. Option : retirer aussi les documents envoyés par ce compte.
 */
export const BlockAppAccountRequest = z.object({
  reason: z
    .string()
    .trim()
    .min(3, "Précisez le motif (3 caractères au moins)")
    .max(300),
  deleteDocuments: z.boolean().default(false),
});
export type BlockAppAccountRequest = z.infer<typeof BlockAppAccountRequest>;
