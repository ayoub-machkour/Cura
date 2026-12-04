/**
 * Profil médical : groupe sanguin, contact d'urgence, notes du médecin. Les antécédents,
 * traitements, allergies… sont des éléments structurés du profil santé (schemas/health.ts).
 * Données de santé : accès restreint (patient et ses proches autorisés, personnel du cabinet),
 * modifications tracées (qui, quels champs, quand).
 */
import { z } from "zod";
import { BLOOD_TYPES, LIMITS } from "../constraints";
import {
  IsoDateTime,
  PersonName,
  PhoneE164,
  safeText,
  Uuid,
} from "../primitives";

export const BloodType = z.enum(BLOOD_TYPES);

export const UpdateMedicalProfileRequest = z
  .object({
    bloodType: BloodType.nullable().default(null),
    emergencyContactName: PersonName.nullable().default(null),
    emergencyContactPhone: PhoneE164.nullable().default(null),
    notes: safeText(LIMITS.medicalNotes.max).nullable().default(null),
  })
  .refine(
    (v) =>
      (v.emergencyContactName === null) === (v.emergencyContactPhone === null),
    {
      error: "Le nom et le téléphone du contact d’urgence vont ensemble",
      path: ["emergencyContactPhone"],
    },
  );
export type UpdateMedicalProfileRequest = z.infer<
  typeof UpdateMedicalProfileRequest
>;

export const MedicalProfileDto = z.object({
  patientId: Uuid,
  bloodType: BloodType.nullable(),
  emergencyContactName: z.string().nullable(),
  emergencyContactPhone: z.string().nullable(),
  notes: z.string().nullable(),
  /** null tant que le profil n'a jamais été renseigné. */
  updatedAt: IsoDateTime.nullable(),
});
export type MedicalProfileDto = z.infer<typeof MedicalProfileDto>;
