import { z } from "zod";
import { IsoDateTime } from "../primitives";

/**
 * Suppression du compte (loi 09-08) : jamais immédiate. Le compte reste utilisable pendant ce délai
 * et la demande s'annule d'un geste (téléphone prêté à un enfant, appui par erreur, compte piraté).
 */
export const ACCOUNT_DELETION_DAYS = 30;

export const AccountDeletionStatusDto = z.object({
  /** null : aucune suppression prévue. */
  pending: z
    .object({ requestedAt: IsoDateTime, dueAt: IsoDateTime })
    .nullable(),
});
export type AccountDeletionStatusDto = z.infer<typeof AccountDeletionStatusDto>;

/** Le mot de passe est redemandé : un enfant qui joue avec le téléphone ne peut pas lancer la suppression. */
export const RequestAccountDeletion = z.object({
  password: z.string().min(1).max(128),
});
export type RequestAccountDeletion = z.infer<typeof RequestAccountDeletion>;

const Row = z.record(z.string(), z.unknown());

/** Export de mes données : mon compte et, pour moi et chaque proche que je gère, tout ce que l'application montre. */
export const DataExportDto = z.object({
  exportedAt: IsoDateTime,
  account: z.object({
    email: z.string(),
    createdAt: IsoDateTime,
    locale: z.string(),
  }),
  people: z.array(
    z.object({
      identity: Row,
      relationship: z.string().nullable(),
      appointments: z.array(Row),
      healthEntries: z.array(Row),
      measurements: z.array(Row),
      lifestyle: Row.nullable(),
      medicalProfile: Row.nullable(),
      documents: z.array(Row),
      waitlist: z.array(Row),
    }),
  ),
});
export type DataExportDto = z.infer<typeof DataExportDto>;
