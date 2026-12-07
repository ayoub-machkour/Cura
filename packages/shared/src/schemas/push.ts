/**
 * Notifications push (Expo). L'application mobile enregistre le jeton de l'appareil après
 * la connexion, et le retire à la déconnexion.
 *
 * Contenu des notifications : jamais de motif médical (visible sur l'écran verrouillé).
 * Données jointes : { type, appointmentId, kind } ; les boutons « Confirmer / Annuler »
 * de la notification appellent l'API authentifiée (aucun secret dans la notification).
 */
import { z } from "zod";
import { IsoDateTime, Uuid } from "../primitives";

export const EXPO_PUSH_TOKEN_PATTERN =
  /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,200}\]$/;

export const PushToken = z
  .string()
  .trim()
  .regex(EXPO_PUSH_TOKEN_PATTERN, "Jeton de notification Expo invalide");

export const RegisterPushTokenRequest = z.object({
  token: PushToken,
  platform: z.enum(["ios", "android"]),
});
export type RegisterPushTokenRequest = z.infer<typeof RegisterPushTokenRequest>;

export const UnregisterPushTokenRequest = z.object({ token: PushToken });

export const PushTokenDto = z.object({
  id: Uuid,
  platform: z.enum(["ios", "android"]),
  createdAt: IsoDateTime,
  lastSeenAt: IsoDateTime,
});
export type PushTokenDto = z.infer<typeof PushTokenDto>;

/** Au plus MAX_PUSH_DEVICES appareils par compte : liste bornée par construction. */
export const MAX_PUSH_DEVICES = 10;
export const PushTokenList = z.object({
  data: z.array(PushTokenDto).max(MAX_PUSH_DEVICES),
});

/** Données jointes à une notification de rappel (lues par l'application mobile). */
export const ReminderPushData = z.object({
  type: z.literal("appointment_reminder"),
  appointmentId: Uuid,
  kind: z.enum(["day_before", "two_hours_before"]),
  /** Le RDV peut encore être confirmé (l'app affiche alors le bouton « Confirmer »). */
  canConfirm: z.boolean(),
});
export type ReminderPushData = z.infer<typeof ReminderPushData>;

/**
 * Données jointes aux notifications du parcours de visite (simples informations) :
 * « le médecin vous appelle », le remerciement de fin de visite, et les excuses quand le médecin a
 * pris du retard, et un mot bienveillant après une annulation ou une absence.
 */
export const VisitPushData = z.object({
  type: z.enum([
    "appointment_called",
    "visit_completed",
    "doctor_delayed",
    "appointment_cancelled",
    "appointment_rescheduled",
    "visit_missed",
    "doctor_late",
  ]),
  appointmentId: Uuid,
});
export type VisitPushData = z.infer<typeof VisitPushData>;

/** Document rédigé ou résumé de consultation : l'appui ouvre la rubrique Santé. */
export const CarePushData = z.object({
  type: z.literal("care_notice"),
  patientId: Uuid,
});
export type CarePushData = z.infer<typeof CarePushData>;

/** Règlement reçu : remerciement et reste à régler ; l'appui ouvre les notifications. */
export const PaymentPushData = z.object({
  type: z.literal("payment_notice"),
  patientId: Uuid,
});
export type PaymentPushData = z.infer<typeof PaymentPushData>;

/** Liste d'attente : une place s'est libérée, réservée quelques minutes pour ce patient. */
export const WaitlistPushData = z.object({
  type: z.literal("waitlist_offer"),
  entryId: Uuid,
  doctorId: Uuid,
  slotId: Uuid,
  patientId: Uuid,
});
export type WaitlistPushData = z.infer<typeof WaitlistPushData>;

/** Durées proposées pour annoncer un retard du médecin (minutes). */
export const DELAY_CHOICES = [5, 10, 15, 30, 45, 60, 90] as const;

export const AnnounceDelayRequest = z.object({
  minutes: z
    .number()
    .int()
    .refine((m) => (DELAY_CHOICES as readonly number[]).includes(m), {
      error: "Durée non proposée",
    }),
});
export type AnnounceDelayRequest = z.infer<typeof AnnounceDelayRequest>;

/** Patient du jour sans l'application (ou sans notifications) : à appeler par téléphone. */
export const PatientToCall = z.object({
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string().nullable(),
  startsAt: IsoDateTime,
  /** Heure de passage estimée avec le retard (à lui dire au téléphone). */
  expectedAt: IsoDateTime,
});
export type PatientToCall = z.infer<typeof PatientToCall>;

export const DelayAnnouncementDto = z.object({
  minutes: z.number().int(),
  sentAt: IsoDateTime,
  /** Patients prévenus sur leur téléphone. */
  notified: z.number().int(),
  /** Patients du jour encore attendus sans l'application : la secrétaire les appelle. */
  toCall: z.array(PatientToCall),
});
export type DelayAnnouncementDto = z.infer<typeof DelayAnnouncementDto>;

export const TodayDelayDto = z.object({
  /** Dernière annonce du jour pour ce médecin, ou null. */
  last: DelayAnnouncementDto.omit({ toCall: true }).nullable(),
});
export type TodayDelayDto = z.infer<typeof TodayDelayDto>;
