import { z } from "zod";
import { USER_ROLES } from "../constraints";
import { LOCALES } from "../i18n/locale";
import {
  BirthDate,
  Email,
  IsoDate,
  IsoDateTime,
  NationalId,
  page,
  PaginationQuery,
  Password,
  PersonName,
  PhoneE164,
  Uuid,
} from "../primitives";
import { Sex } from "./patients";
import { PracticeAccessKind } from "./team";

export const UserRole = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof UserRole>;

export const LoginRequest = z.object({
  email: Email,
  // Pas de règle de complexité au login : on ne révèle rien sur la politique.
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

/** Inscription d'un patient depuis l'app mobile. */
export const RegisterPatientRequest = z.object({
  email: Email,
  password: Password,
  firstName: PersonName,
  lastName: PersonName,
  birthDate: BirthDate,
  sex: Sex,
  phone: PhoneE164,
  /** Facultatif. S'il correspond à un dossier du cabinet, le secrétariat rapproche les deux. */
  nationalId: NationalId.optional(),
});
export type RegisterPatientRequest = z.infer<typeof RegisterPatientRequest>;

/** Changer son mot de passe : l'actuel (ou le temporaire) puis le nouveau, différent. */
export const ChangePasswordRequest = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: Password,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    error: "Choisissez un mot de passe différent de l’actuel",
    path: ["newPassword"],
  });
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

/** Mot de passe oublié : durée de validité du lien envoyé par email. */
export const PASSWORD_RESET_MINUTES = 30;

/** Demander un lien (réponse identique que le compte existe ou non). */
export const ForgotPasswordRequest = z.object({ email: Email });
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequest>;

/** Choisir le nouveau mot de passe avec le jeton reçu par email. */
export const ResetPasswordRequest = z.object({
  token: z.string().min(32).max(128),
  newPassword: Password,
});
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequest>;

export const UserDto = z.object({
  id: Uuid,
  email: z.string(),
  role: UserRole,
  patientId: Uuid.nullable(),
  doctorId: Uuid.nullable(),
  /** Nom du membre du personnel (affiché dans son espace) ; absent pour un patient. */
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  /** Mot de passe temporaire (donné par le médecin) : à remplacer avant toute autre action. */
  mustChangePassword: z.boolean().optional(),
  /** Remplaçant ou stagiaire : accès temporaire en cours (jusqu'au …). */
  access: z
    .object({ kind: PracticeAccessKind, endsOn: IsoDate })
    .nullable()
    .optional(),
});
export type UserDto = z.infer<typeof UserDto>;

/**
 * Session d'une APPLICATION NATIVE (mobile) : pas de cookies, les jetons sont dans la réponse.
 * L'application garde le jeton de renouvellement dans le coffre sécurisé du téléphone
 * (Keychain iOS / Keystore Android) et envoie le jeton d'accès en `Authorization: Bearer`.
 * Mêmes règles que le navigateur : rotation à chaque renouvellement, vol détecté (réutilisation).
 */
export const NativeSessionResponse = z.object({
  user: UserDto,
  accessToken: z.string(),
  accessTokenExpiresAt: IsoDateTime,
  refreshToken: z.string(),
  refreshTokenExpiresAt: IsoDateTime,
});
export type NativeSessionResponse = z.infer<typeof NativeSessionResponse>;

export const NativeRefreshRequest = z.object({
  refreshToken: z.string().min(16).max(256),
});
export type NativeRefreshRequest = z.infer<typeof NativeRefreshRequest>;

/** Le jeton CSRF est aussi renvoyé dans le corps pour les clients qui ne lisent pas les cookies (Swagger). */
export const AuthSessionResponse = z.object({
  user: UserDto,
  csrfToken: z.string(),
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponse>;

/**
 * Double vérification du personnel : après le mot de passe, un code à 6 chiffres envoyé par
 * email. Un ordinateur peut être gardé « de confiance » quelques jours (code plus demandé).
 */
export const LOGIN_CODE_LENGTH = 6;
export const LOGIN_CODE_MINUTES = 10;
export const LOGIN_CODE_MAX_ATTEMPTS = 5;
export const TRUSTED_DEVICE_DAYS = 30;

/** Réponse de la connexion quand un code est demandé (pas encore de session). */
export const LoginCodeChallenge = z.object({
  codeRequired: z.literal(true),
  challengeId: Uuid,
  /** Adresse masquée où le code est parti : « k•••••@gmail.com ». */
  emailHint: z.string(),
  expiresInMinutes: z.number().int(),
});
export type LoginCodeChallenge = z.infer<typeof LoginCodeChallenge>;

export const LoginResponse = z.union([AuthSessionResponse, LoginCodeChallenge]);
export type LoginResponse = z.infer<typeof LoginResponse>;

/** Code saisi : espaces tolérés (« 123 456 »). */
export const LoginCode = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/\s+/g, "") : v),
  z.string().regex(/^\d{6}$/, "Le code a 6 chiffres"),
);

export const VerifyLoginCodeRequest = z.object({
  challengeId: Uuid,
  code: LoginCode,
  /** Ne plus demander de code sur cet ordinateur pendant TRUSTED_DEVICE_DAYS jours. */
  trustDevice: z.boolean().default(false),
});
export type VerifyLoginCodeRequest = z.infer<typeof VerifyLoginCodeRequest>;
export type VerifyLoginCodeInput = z.input<typeof VerifyLoginCodeRequest>;

export const ResendLoginCodeRequest = z.object({ challengeId: Uuid });
export type ResendLoginCodeRequest = z.infer<typeof ResendLoginCodeRequest>;

/**
 * Langue du compte (application patient) : les rappels écrits par le serveur (email, push)
 * partent dans cette langue.
 */
export const UpdateLocaleRequest = z.object({ locale: z.enum(LOCALES) });
export type UpdateLocaleRequest = z.infer<typeof UpdateLocaleRequest>;
