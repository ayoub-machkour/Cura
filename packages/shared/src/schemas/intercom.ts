/**
 * Appel interne entre le médecin et le secrétariat : des messages PRÉDÉFINIS, en direct, sans
 * texte libre (rien de médical ne transite ni n'est conservé). Le médecin appelle le secrétariat
 * (« Pouvez-vous venir ? »), la secrétaire répond en un clic (« J'arrive »).
 */
import { z } from "zod";
import { USER_ROLES } from "../constraints";
import { IsoDateTime, Uuid } from "../primitives";

/** Messages du médecin vers le secrétariat. */
export const INTERCOM_CALLS = [
  "come_please",
  "next_patient",
  "need_file",
  "running_late",
  "short_break",
  "call_me",
] as const;
/** Réponses (et messages) du secrétariat vers le médecin. */
export const INTERCOM_REPLIES = [
  "coming",
  "received",
  "one_moment",
  "patient_not_here",
  "patient_ready",
] as const;
export const INTERCOM_MESSAGES = [
  ...INTERCOM_CALLS,
  ...INTERCOM_REPLIES,
] as const;
export const IntercomMessage = z.enum(INTERCOM_MESSAGES);
export type IntercomMessage = z.infer<typeof IntercomMessage>;

export const INTERCOM_TEXT: Record<
  "fr" | "ar",
  Record<IntercomMessage, string>
> = {
  fr: {
    come_please: "Pouvez-vous venir, s’il vous plaît ?",
    next_patient: "Faites entrer le patient suivant",
    need_file: "J’ai besoin d’un dossier ou d’un document",
    running_late: "Je prends du retard : prévenez les patients",
    short_break: "Petite pause de 10 minutes",
    call_me: "Appelez-moi sur mon téléphone",
    coming: "J’arrive",
    received: "Bien reçu",
    one_moment: "Un instant, je termine avec un patient",
    patient_not_here: "Le patient suivant n’est pas encore arrivé",
    patient_ready: "Le patient suivant est prêt",
  },
  ar: {
    come_please: "عافاك تجي عندي؟",
    next_patient: "دخّل المريض اللي من بعد",
    need_file: "خاصني شي ملف ولا شي وثيقة",
    running_late: "تعطلت شوية: علّم المرضى",
    short_break: "استراحة صغيرة ديال 10 دقايق",
    call_me: "عيّط ليا فالتيليفون",
    coming: "غادي نجي دابا",
    received: "وصلني",
    one_moment: "دقيقة، كنكمل مع شي مريض",
    patient_not_here: "المريض اللي من بعد مازال ماوصلش",
    patient_ready: "المريض اللي من بعد واجد",
  },
};

/** Envoi : à une personne précise (réponse), sinon au secrétariat (médecin) ou aux médecins (secrétariat). */
export const SendIntercomRequest = z.object({
  message: IntercomMessage,
  to: Uuid.optional(),
  /** Réponse à un message reçu (son identifiant). */
  replyTo: Uuid.optional(),
});
export type SendIntercomRequest = z.infer<typeof SendIntercomRequest>;

export const IntercomPerson = z.object({
  userId: Uuid,
  role: z.enum(USER_ROLES),
  /** « Dr Karim Benali », « Nadia Alami », ou l'email d'un compte sans nom. */
  name: z.string(),
});
export type IntercomPerson = z.infer<typeof IntercomPerson>;

/** Combien de destinataires l'ont reçu (connectés à cet instant). 0 : personne en ligne. */
export const SendIntercomResponse = z.object({
  id: Uuid,
  delivered: z.number().int().min(0),
});
export type SendIntercomResponse = z.infer<typeof SendIntercomResponse>;

/** Membres du cabinet connectés en ce moment (hors soi-même). */
export const IntercomOnlineDto = z.object({ people: z.array(IntercomPerson) });
export type IntercomOnlineDto = z.infer<typeof IntercomOnlineDto>;

export const INTERCOM_EVENT = "team.intercom";
export const IntercomEvent = z.object({
  id: Uuid,
  at: IsoDateTime,
  from: IntercomPerson,
  message: IntercomMessage,
  replyTo: Uuid.nullable(),
});
export type IntercomEvent = z.infer<typeof IntercomEvent>;
