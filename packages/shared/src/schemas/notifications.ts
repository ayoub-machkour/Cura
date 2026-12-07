/**
 * Centre de notifications : historique paginé, lu / non lu par utilisateur.
 * Une notification ne contient aucune donnée médicale : qui, quand, quel rendez-vous.
 */
import { z } from "zod";
import { MEDICAL_DOCUMENT_KINDS, NOTIFICATION_KINDS } from "../constraints";
import { IsoDateTime, page, PaginationQuery, Uuid } from "../primitives";
import { DocumentCategory } from "./documents";

export const NotificationKind = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof NotificationKind>;

export const NotificationDto = z.object({
  /** Identifiant croissant (pagination et déduplication). */
  id: z.string(),
  kind: NotificationKind,
  createdAt: IsoDateTime,
  read: z.boolean(),
  patient: z.object({ id: Uuid, firstName: z.string(), lastName: z.string() }),
  /** Médecin du rendez-vous ; null pour un document (il appartient au dossier, pas à un médecin). */
  doctorId: Uuid.nullable(),
  appointmentId: Uuid.nullable(),
  appointmentTypeId: Uuid.nullable(),
  /** Début du rendez-vous concerné. */
  startsAt: IsoDateTime.nullable(),
  /** Document ajouté au dossier (notifications de documents) ; jamais son titre ni son fichier. */
  document: z.object({ id: Uuid, category: DocumentCategory }).nullable(),
  /** Document rédigé par le médecin (ordonnance, arrêt…) ; jamais son contenu. */
  medicalDocument: z
    .object({ id: Uuid, kind: z.enum(MEDICAL_DOCUMENT_KINDS) })
    .nullable(),
  /** Compte rendu dont le résumé pour le patient vient d'être écrit. */
  consultationId: Uuid.nullable(),
  /** Actes déclarés par le médecin, à encaisser par l'accueil (total 0 : visite gratuite). */
  charge: z
    .object({
      invoiceId: Uuid,
      acts: z.array(z.string()),
      totalCents: z.number().int(),
    })
    .nullable(),
  /** Règlement reçu par le cabinet : montant de ce paiement, reste à régler juste après. */
  payment: z
    .object({
      amountCents: z.number().int(),
      remainingCents: z.number().int(),
    })
    .nullable(),
});
export type NotificationDto = z.infer<typeof NotificationDto>;
export const NotificationPage = page(NotificationDto);

export const ListNotificationsQuery = PaginationQuery.extend({
  /** Seulement les non lues. */
  unread: z.stringbool().optional(),
});
export type ListNotificationsQuery = z.infer<typeof ListNotificationsQuery>;

export const UnreadCountDto = z.object({ count: z.number().int().min(0) });
export type UnreadCountDto = z.infer<typeof UnreadCountDto>;

export const NotificationParams = z.object({
  id: z.string().regex(/^[1-9][0-9]{0,18}$/, "Identifiant invalide"),
});
