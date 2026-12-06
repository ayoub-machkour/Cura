/**
 * Installation du cabinet (premier lancement) et nom du cabinet.
 * Le code d'installation est affiché dans les journaux du serveur : seul celui qui a accès à la
 * machine peut installer. Une fois installé, la route d'installation répond 409.
 */
import { z } from "zod";
import { LIMITS } from "../constraints";
import { Email, Password, safeText } from "../primitives";
import { CabinetInfo } from "./doctor-profile";
import { CreateDoctorRequest } from "./doctors";

export const PracticeName = safeText(LIMITS.practiceName.max).pipe(
  z.string().min(LIMITS.practiceName.min, "Nom du cabinet trop court"),
);

export const SetupStatusDto = z.object({
  /** false : rien n'est encore installé, l'écran de connexion mène à l'installation. */
  installed: z.boolean(),
});
export type SetupStatusDto = z.infer<typeof SetupStatusDto>;

export const SetupRequest = z.object({
  setupCode: z
    .string()
    .trim()
    .min(LIMITS.setupCode.min, "Code d'installation incomplet")
    .max(LIMITS.setupCode.max),
  practice: CabinetInfo.pick({ address: true, city: true, phone: true }).extend(
    {
      name: PracticeName,
    },
  ),
  /** Le médecin titulaire et son compte (il se connecte ensuite avec cet email et ce mot de passe). */
  doctor: CreateDoctorRequest.extend({ email: Email, password: Password }),
});
export type SetupRequest = z.infer<typeof SetupRequest>;

export const PracticeDto = z.object({ name: z.string() });
export type PracticeDto = z.infer<typeof PracticeDto>;

export const UpdatePracticeRequest = z.object({ name: PracticeName });
export type UpdatePracticeRequest = z.infer<typeof UpdatePracticeRequest>;
