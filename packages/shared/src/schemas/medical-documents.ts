/**
 * Documents médicaux rédigés dans Cura : ordonnance, arrêt de travail, certificat, lettre
 * d'orientation. Enregistrés STRUCTURÉS : imprimés au cabinet (en-tête, cachet, signature) et
 * envoyés dans l'application du patient (copie numérique sans cachet ni signature).
 * Un document délivré ne se modifie pas : il s'annule (motif) et se refait.
 * Accès : comme le dossier médical (médecin, stagiaire en lecture, patient pour les documents
 * qui lui sont envoyés) ; jamais le secrétariat.
 */
import { z } from "zod";
import { LIMITS, MEDICAL_DOCUMENT_KINDS, PATTERNS } from "../constraints";
import {
  IsoDate,
  IsoDateTime,
  PaginationQuery,
  safeText,
  Uuid,
} from "../primitives";

export const MedicalDocumentKind = z.enum(MEDICAL_DOCUMENT_KINDS);
export type MedicalDocumentKind = z.infer<typeof MedicalDocumentKind>;

/** Vide : le formulaire envoie undefined ; « Obligatoire » plutôt que l'erreur de type de Zod. */
const required = (max: number) =>
  z
    .string({ error: "Obligatoire" })
    .pipe(safeText(max))
    .pipe(z.string().min(1, "Obligatoire"));
const optional = (max: number) =>
  safeText(max)
    .nullable()
    .default(null)
    .transform((v) => (v === "" ? null : v));

/** Une ligne d'ordonnance : le médicament, son dosage, comment le prendre, combien de temps. */
export const PrescriptionItem = z.object({
  medication: required(120),
  dosage: optional(60),
  instructions: required(300),
  duration: optional(60),
});
export type PrescriptionItem = z.infer<typeof PrescriptionItem>;

export const PrescriptionContent = z.object({
  items: z
    .array(PrescriptionItem)
    .min(1, "Ajoutez au moins un médicament")
    .max(20, "20 lignes au plus par ordonnance"),
  notes: optional(500),
});

/** Arrêt de travail : à partir de quand, combien de jours, sorties permises ou non. */
export const SickLeaveContent = z.object({
  startsOn: IsoDate,
  days: z
    .number({ error: "Nombre de jours obligatoire" })
    .int()
    .min(1, "1 jour au moins")
    .max(365, "365 jours au plus"),
  outings: z.enum(["allowed", "not_allowed"]),
  notes: optional(300),
});

/** Certificat (bonne santé, aptitude au sport, absence scolaire…) : titre et texte, préremplis puis relus. */
export const CertificateContent = z.object({
  title: required(120),
  body: required(2000),
});

/** Lettre d'orientation vers un confrère. */
export const ReferralContent = z.object({
  recipient: required(160),
  body: required(3000),
});

const Common = {
  consultationId: Uuid.optional(),
  /** Date du document ; aujourd'hui par défaut, jamais dans le futur. */
  issuedOn: IsoDate.optional(),
  /** Envoyé dans l'application du patient (copie numérique). */
  sharedWithPatient: z.boolean().default(true),
};

export const CreateMedicalDocumentRequest = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("prescription"),
    content: PrescriptionContent,
    ...Common,
  }),
  z.object({
    kind: z.literal("sick_leave"),
    content: SickLeaveContent,
    ...Common,
  }),
  z.object({
    kind: z.literal("certificate"),
    content: CertificateContent,
    ...Common,
  }),
  z.object({
    kind: z.literal("referral"),
    content: ReferralContent,
    ...Common,
  }),
]);
export type CreateMedicalDocumentRequest = z.infer<
  typeof CreateMedicalDocumentRequest
>;
export type CreateMedicalDocumentInput = z.input<
  typeof CreateMedicalDocumentRequest
>;

export const CancelMedicalDocumentRequest = z.object({
  reason: safeText(300).pipe(
    z.string().min(3, "Expliquez en quelques mots pourquoi"),
  ),
});
export type CancelMedicalDocumentRequest = z.infer<
  typeof CancelMedicalDocumentRequest
>;

export const MedicalDocumentParams = z.object({ id: Uuid, documentId: Uuid });
export const ListMedicalDocumentsQuery = PaginationQuery;
export type ListMedicalDocumentsQuery = z.infer<
  typeof ListMedicalDocumentsQuery
>;

/** Le patient tel qu'il figure sur le document. */
const DocumentPatient = z.object({
  firstName: z.string(),
  lastName: z.string(),
  birthDate: IsoDate,
  sex: z.enum(["F", "M"]).nullable(),
});

const Base = z.object({
  id: Uuid,
  patientId: Uuid,
  /** Médecin dont l'en-tête est imprimé (titulaire pour un remplaçant). */
  doctorId: Uuid,
  consultationId: Uuid.nullable(),
  issuedOn: IsoDate,
  sharedWithPatient: z.boolean(),
  patient: DocumentPatient,
  author: z.object({
    /** « Karim Benali » : le médecin qui a rédigé et signe. */
    name: z.string(),
    asReplacement: z.boolean(),
  }),
  cancelled: z.object({ at: IsoDateTime, reason: z.string() }).nullable(),
  /** Le compte connecté peut l'annuler (son auteur, tant qu'il ne l'est pas déjà). */
  canCancel: z.boolean(),
  createdAt: IsoDateTime,
  /** Code imprimé (avec un QR code) pour vérifier l'authenticité du papier. */
  verificationCode: z.string(),
});

export const MedicalDocumentDto = z.discriminatedUnion("kind", [
  Base.extend({
    kind: z.literal("prescription"),
    content: PrescriptionContent,
  }),
  Base.extend({ kind: z.literal("sick_leave"), content: SickLeaveContent }),
  Base.extend({
    kind: z.literal("certificate"),
    content: CertificateContent,
  }),
  Base.extend({ kind: z.literal("referral"), content: ReferralContent }),
]);
export type MedicalDocumentDto = z.infer<typeof MedicalDocumentDto>;

/** Images du papier à en-tête. */
export const LETTERHEAD_IMAGES = ["logo", "stamp", "signature"] as const;
export const LetterheadImage = z.enum(LETTERHEAD_IMAGES);
export type LetterheadImage = z.infer<typeof LetterheadImage>;
export const LetterheadImageParams = z.object({
  id: Uuid,
  image: LetterheadImage,
});

export const PaperSize = z.enum(["A5", "A4"]);
export type PaperSize = z.infer<typeof PaperSize>;

/** Ce que le médecin règle lui-même : lignes de titres, bloc en arabe, INPE, pied de page, format. */
export const UpdateLetterheadRequest = z.object({
  titleLines: optional(400),
  arabicLines: optional(400),
  inpe: z
    .string()
    .trim()
    .regex(/^[0-9]{6,12}$/, "6 à 12 chiffres")
    .nullable()
    .default(null)
    .or(z.literal("").transform(() => null)),
  footer: optional(300),
  paperSize: PaperSize.default("A5"),
  /** N° d'inscription à l'Ordre, corrigé par le médecin lui-même ; absent = inchangé. */
  registrationNumber: z
    .string()
    .trim()
    .min(LIMITS.registrationNumber.min, "3 caractères au moins")
    .max(LIMITS.registrationNumber.max)
    .regex(
      PATTERNS.registrationNumber.js,
      "Chiffres, lettres, / ou - seulement",
    )
    .optional(),
});
export type UpdateLetterheadRequest = z.infer<typeof UpdateLetterheadRequest>;
export type UpdateLetterheadInput = z.input<typeof UpdateLetterheadRequest>;

/** Papier à en-tête : réglages du médecin + identité et cabinet repris de son profil. */
export const LetterheadDto = z.object({
  doctorId: Uuid,
  firstName: z.string(),
  lastName: z.string(),
  specialty: z.string(),
  registrationNumber: z.string(),
  cabinet: z.object({
    address: z.string().nullable(),
    city: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  titleLines: z.string().nullable(),
  arabicLines: z.string().nullable(),
  inpe: z.string().nullable(),
  footer: z.string().nullable(),
  paperSize: PaperSize,
  hasLogo: z.boolean(),
  hasStamp: z.boolean(),
  hasSignature: z.boolean(),
  /** Pour recharger les images après un changement. */
  updatedAt: IsoDateTime.nullable(),
});
export type LetterheadDto = z.infer<typeof LetterheadDto>;

// --- Vérification d'authenticité (page publique, sans compte) -----------------------------

/** 16 caractères, alphabet de Crockford (sans I, L, O, U). */
export const VERIFICATION_CODE_LENGTH = 16;
const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]{16}$/;

/**
 * Code tel que recopié par une personne : espaces, tirets et minuscules acceptés ; O lu comme 0,
 * I et L comme 1 (confusions courantes à la lecture d'un papier).
 */
export function normalizeVerificationCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

/** « ABCD-EFGH-JKMN-PQRS » : lisible et facile à recopier. */
export function formatVerificationCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

export const VerificationCodeParams = z.object({
  code: z
    .string()
    .max(40)
    .transform(normalizeVerificationCode)
    .pipe(z.string().regex(CROCKFORD, "Code de vérification invalide")),
});

/**
 * Ce qu'une pharmacie, un employeur ou une assurance apprend en scannant le papier : de quoi
 * reconnaître le document, jamais son contenu médical.
 */
export const DocumentVerificationDto = z.object({
  status: z.enum(["valid", "cancelled"]),
  kind: MedicalDocumentKind,
  issuedOn: IsoDate,
  doctor: z.object({
    firstName: z.string(),
    lastName: z.string(),
    specialty: z.string(),
    registrationNumber: z.string(),
  }),
  /** Remplaçant qui a signé ; null quand c'est le médecin lui-même. */
  replacement: z.string().nullable(),
  /** « A. A. » */
  patientInitials: z.string(),
  /** Ordonnance : nombre de lignes, pour repérer une ligne ajoutée à la main. */
  lineCount: z.number().int().nullable(),
  cancelledOn: IsoDate.nullable(),
});
export type DocumentVerificationDto = z.infer<typeof DocumentVerificationDto>;
