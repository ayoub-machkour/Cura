import { z } from "zod";
import { IsoDate, IsoDateTime, Uuid } from "../primitives";

/** Plage la plus longue d'une inscription (jours). */
export const WAITLIST_MAX_DAYS = 90;
/** Durée pendant laquelle une place libérée reste réservée à l'inscrit prévenu. */
export const WAITLIST_OFFER_MINUTES = 30;
/** Matin : avant 13 h (heure du cabinet) ; après-midi : à partir de 13 h. */
export const WAITLIST_AFTERNOON_HOUR = 13;

export const WAITLIST_PERIODS = ["any", "morning", "afternoon"] as const;
export const WaitlistPeriod = z.enum(WAITLIST_PERIODS);
export type WaitlistPeriod = z.infer<typeof WaitlistPeriod>;

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export const CreateWaitlistEntryRequest = z
  .object({
    doctorId: Uuid,
    /** Patient : son dossier par défaut, ou celui d'un proche. Cabinet : obligatoire. */
    patientId: Uuid.optional(),
    /** Soin souhaité : la place proposée se réserve alors en un geste. */
    appointmentTypeId: Uuid.optional(),
    fromDate: IsoDate,
    toDate: IsoDate,
    dayPeriod: WaitlistPeriod.default("any"),
  })
  .refine((r) => r.toDate >= r.fromDate, {
    message: "La fin de la période précède son début",
    path: ["toDate"],
  })
  .refine(
    (r) => dayNumber(r.toDate) - dayNumber(r.fromDate) <= WAITLIST_MAX_DAYS,
    {
      message: `Période limitée à ${WAITLIST_MAX_DAYS} jours`,
      path: ["toDate"],
    },
  );
export type CreateWaitlistEntryRequest = z.infer<
  typeof CreateWaitlistEntryRequest
>;

export const ListWaitlistQuery = z.object({ doctorId: Uuid });
export type ListWaitlistQuery = z.infer<typeof ListWaitlistQuery>;

/** Place libérée, réservée à cet inscrit jusqu'à `expiresAt`. */
export const WaitlistOfferDto = z.object({
  slotId: Uuid,
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type WaitlistOfferDto = z.infer<typeof WaitlistOfferDto>;

export const WaitlistEntryDto = z.object({
  id: Uuid,
  patientId: Uuid,
  patientFirstName: z.string(),
  patientLastName: z.string(),
  doctorId: Uuid,
  appointmentTypeId: Uuid.nullable(),
  fromDate: IsoDate,
  toDate: IsoDate,
  dayPeriod: WaitlistPeriod,
  createdAt: IsoDateTime,
  /** Rang chez ce médecin (1 = prochain prévenu). */
  position: z.number().int().min(1),
  /** Inscrit par le patient depuis l'application, ou par le cabinet. */
  addedByPatient: z.boolean(),
  offer: WaitlistOfferDto.nullable(),
});
export type WaitlistEntryDto = z.infer<typeof WaitlistEntryDto>;

export const WaitlistListDto = z.object({ data: z.array(WaitlistEntryDto) });
export type WaitlistListDto = z.infer<typeof WaitlistListDto>;
