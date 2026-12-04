/**
 * Rapprochement de dossiers : un patient s'inscrit librement dans l'app (nouveau dossier) ;
 * s'il était déjà suivi au cabinet, le secrétariat valide le rapprochement et le compte est
 * rattaché au dossier historique (son historique devient visible dans l'app).
 */
import { z } from "zod";
import { IsoDateTime, page, PaginationQuery, Uuid } from "../primitives";
import { PatientDto } from "./patients";

export const LinkRequestReason = z.enum(["auto_match", "staff"]);

export const LinkRequestDto = z.object({
  id: Uuid,
  reason: LinkRequestReason,
  createdAt: IsoDateTime,
  /** Dossier créé par l'inscription dans l'app (fusionné puis archivé). */
  source: PatientDto,
  /** Dossier historique du cabinet (conservé). */
  target: PatientDto,
  sourceHasAccount: z.boolean(),
});
export type LinkRequestDto = z.infer<typeof LinkRequestDto>;

export const LinkRequestPage = page(LinkRequestDto);
export const ListLinkRequestsQuery = PaginationQuery;

export const CreateLinkRequest = z.object({
  /** Dossier historique auquel rattacher ce dossier. */
  targetPatientId: Uuid,
});
export type CreateLinkRequest = z.infer<typeof CreateLinkRequest>;

export const MergeResultDto = z.object({
  patient: PatientDto,
  movedAppointments: z.number().int(),
});
export type MergeResultDto = z.infer<typeof MergeResultDto>;
