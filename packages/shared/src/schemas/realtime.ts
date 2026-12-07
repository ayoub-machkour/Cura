/**
 * Contrat temps réel (Socket.io, chemin /api/socket.io).
 *
 * Authentification : le cookie httpOnly de session est envoyé automatiquement à la
 * connexion (navigateur), ou `auth: { token }` pour un client natif.
 *
 * Salles :
 *  - patient  → rejoint automatiquement `patient:<patientId>` (ses propres RDV uniquement) ;
 *  - médecin  → rejoint automatiquement `doctor:<doctorId>` ;
 *  - personnel → émet `subscribe` { doctorId } pour suivre l'agenda / la file d'un médecin.
 *
 * Livraison « au moins une fois » : un même événement peut arriver deux fois (dédupliquer
 * par `id`) et l'ordre n'est pas garanti entre instances (comparer `data.version`).
 * Recommandation client : traiter l'événement comme un signal d'invalidation et
 * recharger la file / l'agenda concernés.
 */
import { z } from "zod";
import { EVENT_ACTORS } from "../constraints";
import { IsoDateTime, Uuid } from "../primitives";
import { AppointmentDto, AppointmentStatus } from "./appointments";
import { DocumentCategory } from "./documents";

/**
 * Sous /api : le cookie de session (httpOnly, chemin /api) est envoyé par le navigateur à la
 * connexion. Sur /socket.io, il ne l'était pas : la connexion temps réel échouait dans un navigateur.
 */
export const REALTIME_PATH = "/api/socket.io";

export const REALTIME_EVENTS = [
  "appointment.booked",
  "appointment.cancelled",
  "appointment.status_changed",
] as const;
export const RealtimeEventType = z.enum(REALTIME_EVENTS);
export type RealtimeEventType = z.infer<typeof RealtimeEventType>;

/**
 * Qui a fait l'action : le patient (application, lien d'email) ou le cabinet. Chacun est prévenu
 * des actions de l'autre, jamais des siennes.
 */
export const EventActor = z.enum(EVENT_ACTORS);
export type EventActor = z.infer<typeof EventActor>;

export const AppointmentEventData = AppointmentDto.extend({
  previousStatus: AppointmentStatus.nullable().optional(),
  actor: EventActor.optional(),
  /** Déplacement : rendez-vous remplacé (sur le nouveau) / remplaçant (sur l'ancien). */
  rescheduledFromId: z.uuid().optional(),
  rescheduledToId: z.uuid().optional(),
});
export type AppointmentEventData = z.infer<typeof AppointmentEventData>;

export const RealtimeEnvelope = z.object({
  /** Identifiant unique et croissant de l'événement (clé de déduplication). */
  id: z.string(),
  type: RealtimeEventType,
  occurredAt: IsoDateTime,
  data: AppointmentEventData,
});
export type RealtimeEnvelope = z.infer<typeof RealtimeEnvelope>;

/**
 * Document ajouté au dossier : au patient (salle `patient:<id>`) s'il vient du médecin, aux
 * soignants (salle `clinicians`) s'il vient du patient. Ni titre ni nom de fichier.
 */
export const DOCUMENT_ADDED_EVENT = "document.added";
export const DocumentAddedEvent = z.object({
  id: z.string(),
  type: z.literal(DOCUMENT_ADDED_EVENT),
  occurredAt: IsoDateTime,
  data: z.object({
    documentId: Uuid,
    patientId: Uuid,
    category: DocumentCategory,
    uploadedByRole: z.enum(["patient", "doctor"]),
  }),
});
export type DocumentAddedEvent = z.infer<typeof DocumentAddedEvent>;

/**
 * Nouvelle notification sans autre événement temps réel (document rédigé, résumé de consultation…) :
 * les écrans concernés rechargent la cloche et les listes. Aucune donnée de santé.
 */
export const NOTICE_EVENT = "notice.created";
export const NoticeEvent = z.object({
  id: z.string(),
  type: z.literal(NOTICE_EVENT),
  occurredAt: IsoDateTime,
  data: z.object({
    audience: z.enum(["cabinet", "patient"]),
    kind: z.string(),
    patientId: Uuid,
    doctorId: Uuid.nullable(),
    /** Compte qui a agi : il n'est pas alerté de sa propre action. */
    actorId: Uuid.nullable().optional(),
  }),
});
export type NoticeEvent = z.infer<typeof NoticeEvent>;

/**
 * Un patient a ajouté un proche depuis l'application : nouveau dossier, ou dossier déjà suivi
 * rattaché avec le code du guichet. Envoyé à tout le cabinet (aucune donnée de santé).
 */
export const FAMILY_MEMBER_ADDED_EVENT = "family.member_added";
export const FamilyMemberAddedEvent = z.object({
  id: z.string(),
  type: z.literal(FAMILY_MEMBER_ADDED_EVENT),
  occurredAt: IsoDateTime,
  data: z.object({
    patientId: Uuid,
    guardianPatientId: Uuid,
    linked: z.boolean(),
  }),
});
export type FamilyMemberAddedEvent = z.infer<typeof FamilyMemberAddedEvent>;

/**
 * Liste d'attente : un créneau libéré est proposé à un inscrit (son téléphone est prévenu) ;
 * pour les autres patients, il redevient indisponible le temps de la proposition.
 */
export const WAITLIST_OFFERED_EVENT = "waitlist.offered";
export const WaitlistOfferedEvent = z.object({
  id: z.string(),
  type: z.literal(WAITLIST_OFFERED_EVENT),
  occurredAt: IsoDateTime,
  data: z.object({
    entryId: Uuid,
    patientId: Uuid,
    doctorId: Uuid,
    slotId: Uuid,
    startsAt: IsoDateTime,
    expiresAt: IsoDateTime,
  }),
});
export type WaitlistOfferedEvent = z.infer<typeof WaitlistOfferedEvent>;

export const SubscribeRequest = z.object({ doctorId: Uuid });
export type SubscribeRequest = z.infer<typeof SubscribeRequest>;

/**
 * Disponibilités en direct (tout utilisateur connecté, y compris les patients) :
 * émettre `watch_availability` { doctorId } puis recevoir `slot.availability`.
 * Aucune donnée personnelle : seulement « tel créneau vient d'être pris / libéré ».
 */
export const AVAILABILITY_EVENT = "slot.availability";
export const AvailabilityEvent = z.object({
  doctorId: Uuid,
  slotId: Uuid,
  startsAt: IsoDateTime,
  available: z.boolean(),
});
export type AvailabilityEvent = z.infer<typeof AvailabilityEvent>;

export type SubscribeAck =
  { ok: true } | { ok: false; code: string; message: string };
