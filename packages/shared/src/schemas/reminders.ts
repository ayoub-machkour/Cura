/**
 * Rappels J-1 / H-2 et actions « Confirmer / Annuler » depuis l'email.
 *
 * Le lien de l'email ouvre une PAGE de l'application (jamais une action directe : les
 * antivirus de messagerie « cliquent » sur les liens pour les analyser). La page affiche
 * le récapitulatif (GET), puis l'action n'est appliquée qu'au clic sur le bouton (POST).
 */
import { z } from "zod";
import { IsoDateTime, Uuid } from "../primitives";
import { AppointmentStatus } from "./appointments";

export const AppointmentAction = z.enum(["confirm", "cancel"]);
export type AppointmentAction = z.infer<typeof AppointmentAction>;

const Token = z
  .string()
  .trim()
  .min(20)
  .max(2048)
  .regex(/^[A-Za-z0-9._-]+$/, "Lien invalide");

/** Le jeton passe en query string pour la lecture : les logs n'enregistrent jamais la query string. */
export const AppointmentActionQuery = z.object({ token: Token });
export const AppointmentActionRequest = z.object({ token: Token });

export const AppointmentActionPreview = z.object({
  action: AppointmentAction,
  appointment: z.object({
    id: Uuid,
    status: AppointmentStatus,
    startsAt: IsoDateTime,
    patientFirstName: z.string(),
    doctorName: z.string(),
    serviceLabel: z.string(),
    timezone: z.string(),
  }),
  /** false si l'action n'est plus possible (RDV passé, annulé…) ; `reason` explique pourquoi. */
  canApply: z.boolean(),
  reason: z.string().nullable(),
});
export type AppointmentActionPreview = z.infer<typeof AppointmentActionPreview>;

export const AppointmentActionResult = z.object({
  action: AppointmentAction,
  status: AppointmentStatus,
  /** true si l'action avait déjà été faite (double clic, second email) : rien n'a changé. */
  alreadyDone: z.boolean(),
});
export type AppointmentActionResult = z.infer<typeof AppointmentActionResult>;

export const ReminderKind = z.enum(["day_before", "two_hours_before"]);
export const ReminderStatus = z.enum([
  "pending",
  "sending",
  "sent",
  "failed",
  "cancelled",
  "skipped",
]);

/** Suivi d'envoi, pour le secrétariat (« le patient a-t-il été prévenu ? »). */
export const ReminderDto = z.object({
  id: Uuid,
  kind: ReminderKind,
  status: ReminderStatus,
  dueAt: IsoDateTime,
  sentAt: IsoDateTime.nullable(),
  attempts: z.number().int(),
  emailRecipients: z.number().int().nullable(),
  pushRecipients: z.number().int().nullable(),
  skipReason: z
    .enum(["no_recipient", "appointment_inactive", "too_late"])
    .nullable(),
});
export type ReminderDto = z.infer<typeof ReminderDto>;

/** Au plus deux rappels par RDV : liste bornée par construction. */
export const ReminderList = z.object({ data: z.array(ReminderDto).max(2) });
