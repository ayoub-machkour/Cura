import { z } from "zod";
import { APPOINTMENT_STATUSES, BOOKING_SOURCES, LIMITS } from "../constraints";
import {
  IsoDateTime,
  page,
  PaginationQuery,
  safeText,
  Uuid,
} from "../primitives";
import { SlotDto } from "./slots";

export const AppointmentStatus = z.enum(APPOINTMENT_STATUSES);
export type AppointmentStatus = z.infer<typeof AppointmentStatus>;
export const BookingSource = z.enum(BOOKING_SOURCES);

export const BookAppointmentRequest = z.object({
  slotId: Uuid,
  appointmentTypeId: Uuid,
  /** Généré par le client AVANT l'envoi et réutilisé à chaque retry. */
  idempotencyKey: Uuid,
  /** Jeton reçu lors de la pré-réservation du créneau. */
  holdToken: z.string().min(16).max(128).optional(),
  note: safeText(LIMITS.note.max).optional(),
  /**
   * Personnel : patient concerné (requis).
   * Patient : soi-même par défaut, ou un proche rattaché à son compte famille.
   */
  patientId: Uuid.optional(),
  /** RDV de contrôle fixé par le cabinet : visite d'origine (personnel uniquement). */
  followUpOfId: Uuid.optional(),
});
export type BookAppointmentRequest = z.infer<typeof BookAppointmentRequest>;

/**
 * Déplacer un rendez-vous vers un autre créneau du même médecin, en un seul geste : le nouveau
 * est pris et l'ancien libéré ensemble (jamais l'un sans l'autre). Même soin, même note.
 */
export const RescheduleAppointmentRequest = z.object({
  slotId: Uuid,
  idempotencyKey: Uuid,
  holdToken: z.string().min(16).max(128).optional(),
});
export type RescheduleAppointmentRequest = z.infer<
  typeof RescheduleAppointmentRequest
>;

export const HoldSlotRequest = z.object({ appointmentTypeId: Uuid });
export const SlotParams = z.object({ slotId: Uuid });

export const SlotHoldResponse = z.object({
  slotId: Uuid,
  holdToken: z.string(),
  expiresAt: IsoDateTime,
});
export type SlotHoldResponse = z.infer<typeof SlotHoldResponse>;

export const CancelAppointmentRequest = z.object({
  reason: safeText(LIMITS.cancelReason.max).optional(),
});

export const AppointmentDto = z.object({
  id: Uuid,
  doctorId: Uuid,
  patientId: Uuid,
  appointmentTypeId: Uuid,
  /** null : visite sans rendez-vous, ou RDV annulé/manqué dont le créneau a été supprimé. */
  slotId: Uuid.nullable(),
  isWalkIn: z.boolean(),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  status: AppointmentStatus,
  source: BookingSource,
  /** Incrémenté à chaque changement : sert au verrouillage optimiste (expectedVersion). */
  version: z.number().int().min(1),
  checkedInAt: IsoDateTime.nullable(),
  consultationStartedAt: IsoDateTime.nullable(),
  completedAt: IsoDateTime.nullable(),
  /** Visite d'origine si ce RDV est un contrôle. */
  followUpOfId: Uuid.nullable(),
});
export type AppointmentDto = z.infer<typeof AppointmentDto>;

/** Corps commun des transitions de statut. */
export const AppointmentTransitionRequest = z.object({
  /** Si fourni, la transition échoue (409 STALE_VERSION) quand le RDV a changé entre-temps. */
  expectedVersion: z.number().int().min(1).optional(),
});
export type AppointmentTransitionRequest = z.infer<
  typeof AppointmentTransitionRequest
>;

export const AppointmentPage = page(AppointmentDto);

/** Ligne d'agenda du cabinet : le RDV et de quoi l'afficher (nom, téléphone pour rappeler). */
export const AgendaEntryDto = AppointmentDto.extend({
  patientFirstName: z.string(),
  patientLastName: z.string(),
  patientPhone: z.string(),
  /** Note laissée par le cabinet pour le médecin. Jamais montrée au patient. */
  note: z.string().nullable(),
});
export type AgendaEntryDto = z.infer<typeof AgendaEntryDto>;
export const AgendaPage = page(AgendaEntryDto);

export const ListMyAppointmentsQuery = PaginationQuery.extend({
  scope: z.enum(["upcoming", "past"]).default("upcoming"),
  /** Filtrer sur un membre de la famille ; par défaut : soi-même ET tous ses proches. */
  patientId: Uuid.optional(),
});
export type ListMyAppointmentsQuery = z.infer<typeof ListMyAppointmentsQuery>;

/** Historique des visites d'un patient (cabinet). */
export const ListPatientAppointmentsQuery = PaginationQuery.extend({
  scope: z.enum(["upcoming", "past"]).default("past"),
});
export type ListPatientAppointmentsQuery = z.infer<
  typeof ListPatientAppointmentsQuery
>;

export const ListAgendaQuery = PaginationQuery.extend({
  doctorId: Uuid,
  from: IsoDateTime,
  to: IsoDateTime,
}).refine((q) => q.from < q.to, {
  error: "`from` doit précéder `to`",
  path: ["to"],
});
export type ListAgendaQuery = z.infer<typeof ListAgendaQuery>;

export const SlotUnavailableReason = z.enum([
  "ALREADY_BOOKED",
  "HELD_BY_OTHER",
  "LOCK_CONTENTION",
  "BLOCKED",
  "NOT_ONLINE_BOOKABLE",
  "TOO_LATE",
  /** Retiré par le cabinet (nouveaux horaires, congé, jour férié) pendant que le patient le choisissait. */
  "REMOVED",
]);
export type SlotUnavailableReason = z.infer<typeof SlotUnavailableReason>;

/** Corps d'une réponse 409 : l'UX enchaîne directement sur les alternatives. */
export const SlotUnavailableResponse = z.object({
  code: z.literal("SLOT_UNAVAILABLE"),
  reason: SlotUnavailableReason,
  message: z.string(),
  requestId: z.string().optional(),
  alternatives: z.array(SlotDto),
});
export type SlotUnavailableResponse = z.infer<typeof SlotUnavailableResponse>;
