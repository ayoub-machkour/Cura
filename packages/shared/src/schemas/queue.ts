import { z } from "zod";
import { LIMITS } from "../constraints";
import { IsoDate, IsoDateTime, safeText, Uuid } from "../primitives";
import { AppointmentStatus } from "./appointments";

export const QueueQuery = z.object({ doctorId: Uuid });
export type QueueQuery = z.infer<typeof QueueQuery>;

/** Patient venu sans rendez-vous : entre directement en salle d'attente. */
export const CreateWalkInRequest = z.object({
  patientId: Uuid,
  doctorId: Uuid,
  appointmentTypeId: Uuid,
  note: safeText(LIMITS.note.max).optional(),
});
export type CreateWalkInRequest = z.infer<typeof CreateWalkInRequest>;

export const QueueEntryDto = z.object({
  appointmentId: Uuid,
  patientId: Uuid,
  patientFirstName: z.string(),
  patientLastName: z.string(),
  appointmentTypeId: Uuid,
  startsAt: IsoDateTime,
  status: AppointmentStatus,
  version: z.number().int(),
  checkedInAt: IsoDateTime.nullable(),
  consultationStartedAt: IsoDateTime.nullable(),
  /** Rang dans la salle d'attente (1 = prochain appelé), null hors salle d'attente. */
  position: z.number().int().min(1).nullable(),
  /** Patient attendu dont l'heure de RDV est dépassée. */
  isLate: z.boolean(),
  /** Patient venu sans rendez-vous. */
  isWalkIn: z.boolean(),
  /** Note laissée par le cabinet pour le médecin (accueil, prise de rendez-vous). Jamais montrée au patient. */
  note: z.string().nullable(),
  /**
   * Priorité en salle d'attente (null hors salle d'attente) :
   *  - `due`     : RDV dont l'heure est arrivée, passent en premier, par heure de RDV ;
   *  - `walk_in` : sans RDV, passent dans les trous (absences, avance), par ordre d'arrivée ;
   *  - `early`   : arrivés en avance, attendent leur heure.
   */
  group: z.enum(["due", "walk_in", "early"]).nullable(),
});
export type QueueEntryDto = z.infer<typeof QueueEntryDto>;

/** File d'attente du jour d'un médecin (jour calendaire dans SON fuseau). */
export const QueueDto = z.object({
  doctorId: Uuid,
  date: IsoDate,
  inConsultation: QueueEntryDto.nullable(),
  /** Patients arrivés, ordre d'arrivée (premier arrivé, premier appelé). */
  waiting: z.array(QueueEntryDto),
  /** Patients attendus aujourd'hui, pas encore arrivés, par heure de RDV. */
  expected: z.array(QueueEntryDto),
});
export type QueueDto = z.infer<typeof QueueDto>;

/** Vue patient : sa place dans la file (app mobile). */
export const QueuePositionDto = z.object({
  appointmentId: Uuid,
  status: AppointmentStatus,
  /** Nombre de patients à passer avant lui (0 = c'est son tour ou il est en consultation). */
  patientsAhead: z.number().int().min(0).nullable(),
});
export type QueuePositionDto = z.infer<typeof QueuePositionDto>;
