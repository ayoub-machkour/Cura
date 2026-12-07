import type { NotificationKindValue } from "../constraints";
import type { AppointmentEventData } from "../schemas/realtime";

export interface DerivedNotification {
  audience: "cabinet" | "patient";
  kind: NotificationKindValue;
}

/**
 * Règle UNIQUE : quel événement de rendez-vous prévient qui.
 *  - action d'un patient (application, lien d'email) → le cabinet ;
 *  - action du cabinet → le patient et les proches qui gèrent son dossier.
 * Personne n'est prévenu de sa propre action. Un patient venu sans rendez-vous (sans créneau)
 * est déjà au cabinet : rien à signaler.
 */
export function deriveNotification(
  eventType: string,
  data: AppointmentEventData,
): DerivedNotification | null {
  const confirmed =
    eventType === "appointment.status_changed" && data.status === "confirmed";
  // Déplacement : l'ancien rendez-vous s'annule sans prévenir, le nouveau dit « déplacé ».
  if (eventType === "appointment.cancelled" && data.rescheduledToId)
    return null;
  if (eventType === "appointment.booked" && data.rescheduledFromId) {
    if (data.actor === "patient")
      return { audience: "cabinet", kind: "rescheduled_by_patient" };
    if (data.actor === "cabinet")
      return { audience: "patient", kind: "rescheduled_by_cabinet" };
  }
  if (data.actor === "patient") {
    if (eventType === "appointment.booked")
      return { audience: "cabinet", kind: "booked_online" };
    if (eventType === "appointment.cancelled")
      return { audience: "cabinet", kind: "cancelled_by_patient" };
    if (confirmed) return { audience: "cabinet", kind: "confirmed_by_patient" };
    return null;
  }
  if (data.actor === "cabinet") {
    if (eventType === "appointment.booked" && data.slotId) {
      return {
        audience: "patient",
        kind: data.followUpOfId ? "follow_up_scheduled" : "booked_by_cabinet",
      };
    }
    if (eventType === "appointment.cancelled")
      return { audience: "patient", kind: "cancelled_by_cabinet" };
    if (confirmed) return { audience: "patient", kind: "confirmed_by_cabinet" };
  }
  return null;
}
