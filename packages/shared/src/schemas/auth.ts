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

/** Création d'un compte du personnel (admin uniquement). */
export const CreateStaffUserRequest = z
  .object({
    email: Email,
    password: Password,
    role: z.enum(["admin", "doctor", "secretary"]),
    doctorId: Uuid.optional(),
  })
  .refine((v) => (v.role === "doctor") === (v.doctorId !== undefined), {
    error:
      "Choisissez le médecin lié à ce compte (uniquement pour le rôle Médecin)",
    path: ["doctorId"],
  });
export type CreateStaffUserRequest = z.infer<typeof CreateStaffUserRequest>;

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

/** Compte vu par l'administrateur (gestion du personnel). */
export const AccountDto = UserDto.extend({
  isActive: z.boolean(),
  lastLoginAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type AccountDto = z.infer<typeof AccountDto>;

export const ListAccountsQuery = PaginationQuery.extend({
  /** Par défaut : le personnel (admin, médecin, secrétariat). */
  role: UserRole.optional(),
});
export type ListAccountsQuery = z.infer<typeof ListAccountsQuery>;

export const AccountPage = page(AccountDto);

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
 * Langue du compte (application patient) : les rappels écrits par le serveur (email, push)
 * partent dans cette langue.
 */
export const UpdateLocaleRequest = z.object({ locale: z.enum(LOCALES) });
export type UpdateLocaleRequest = z.infer<typeof UpdateLocaleRequest>;
