/**
 * Suivi des consultations : le dossier garde la trace de chaque visite, dans le temps, comme un
 * suivi de colis (rendez-vous pris, arrivée, appel, fin), avec le compte rendu du médecin et les
 * documents ajoutés ce jour-là.
 *
 * Le compte rendu a deux parties :
 *  - la partie MÉDICALE (examen, diagnostic, conduite à tenir) : médecin et stagiaire seulement ;
 *  - le MOTIF et le RÉSUMÉ POUR LE PATIENT : visibles aussi par le patient dans son application.
 * Jamais le secrétariat. Seul le médecin qui l'a écrit le corrige ; chaque correction est tracée.
 */
import { z } from "zod";
import { LIMITS } from "../constraints";
import { IsoDateTime, PaginationQuery, safeText, Uuid } from "../primitives";
import { DocumentDto } from "./documents";
import { MedicalDocumentDto } from "./medical-documents";

/** Texte facultatif : vide ou espaces = absent (null). */
const optionalText = (max: number) =>
  safeText(max)
    .nullable()
    .default(null)
    .transform((v) => (v === "" ? null : v));

const ConsultationFields = z.object({
  reason: optionalText(LIMITS.consultationReason.max),
  examination: optionalText(LIMITS.consultationExamination.max),
  diagnosis: optionalText(LIMITS.consultationDiagnosis.max),
  plan: optionalText(LIMITS.consultationPlan.max),
  patientSummary: optionalText(LIMITS.consultationSummary.max),
});

const notEmpty = (v: z.infer<typeof ConsultationFields>) =>
  [v.reason, v.examination, v.diagnosis, v.plan, v.patientSummary].some(
    (field) => field !== null,
  );
const EMPTY_ERROR = {
  error: "Écrivez au moins une rubrique du compte rendu",
  path: ["reason"],
};

/**
 * Nouveau compte rendu : rattaché au rendez-vous du jour (en consultation ou terminé), ou libre
 * (sans rendez-vous) à la date donnée, jamais dans le futur.
 */
export const CreateConsultationRequest = ConsultationFields.extend({
  appointmentId: Uuid.optional(),
  occurredAt: IsoDateTime.optional(),
}).refine(notEmpty, EMPTY_ERROR);
export type CreateConsultationRequest = z.infer<
  typeof CreateConsultationRequest
>;
export type CreateConsultationInput = z.input<typeof CreateConsultationRequest>;

/** Correction par son auteur : toutes les rubriques sont renvoyées (remplacement complet). */
export const UpdateConsultationRequest = ConsultationFields.refine(
  notEmpty,
  EMPTY_ERROR,
);
export type UpdateConsultationRequest = z.infer<
  typeof UpdateConsultationRequest
>;

export const ConsultationParams = z.object({ id: Uuid, consultationId: Uuid });

export const ListConsultationsQuery = PaginationQuery;
export type ListConsultationsQuery = z.infer<typeof ListConsultationsQuery>;

export const ConsultationDto = z.object({
  id: Uuid,
  reason: z.string().nullable(),
  patientSummary: z.string().nullable(),
  /** Partie médicale : null pour le patient (elle reste au cabinet). */
  clinical: z
    .object({
      examination: z.string().nullable(),
      diagnosis: z.string().nullable(),
      plan: z.string().nullable(),
    })
    .nullable(),
  author: z.object({
    name: z.string(),
    /** Écrit par un remplaçant, sur l'agenda du titulaire. */
    asReplacement: z.boolean(),
  }),
  createdAt: IsoDateTime,
  /** Différent de createdAt : le compte rendu a été corrigé. */
  updatedAt: IsoDateTime,
  /** Le compte connecté en est l'auteur (lui seul peut le corriger). */
  canEdit: z.boolean(),
});
export type ConsultationDto = z.infer<typeof ConsultationDto>;

/**
 * Une étape du suivi : une visite (rendez-vous vu par le médecin), avec ou sans compte rendu, ou
 * une consultation notée sans rendez-vous.
 */
export const VisitRecordDto = z.object({
  /** Identifiant de l'étape : celui du compte rendu, sinon celui du rendez-vous. */
  key: Uuid,
  at: IsoDateTime,
  doctor: z.object({ id: Uuid, name: z.string() }),
  appointment: z
    .object({
      id: Uuid,
      appointmentTypeId: Uuid,
      typeLabel: z.string(),
      /** Les étapes, chacune à son heure : prise du rendez-vous, arrivée, appel, fin. */
      bookedAt: IsoDateTime,
      startsAt: IsoDateTime,
      checkedInAt: IsoDateTime.nullable(),
      startedAt: IsoDateTime.nullable(),
      completedAt: IsoDateTime.nullable(),
      isWalkIn: z.boolean(),
    })
    .nullable(),
  consultation: ConsultationDto.nullable(),
  /** Fichiers rattachés au compte rendu (bilan, résultat, scan…). */
  documents: z.array(DocumentDto),
  /** Ordonnances, arrêts, certificats et lettres rédigés lors de cette consultation. */
  medicalDocuments: z.array(MedicalDocumentDto),
});
export type VisitRecordDto = z.infer<typeof VisitRecordDto>;
