import { getDisplayLocale } from "../i18n/locale";
/**
 * Documents du dossier patient (ordonnances, analyses, imagerie…), déposés par le patient
 * (pour lui ou un proche) ou par le médecin. Mêmes règles d'accès que les données de santé :
 * jamais le secrétariat.
 *
 * Le fichier est envoyé TEL QUEL dans le corps de la requête (Content-Type = son format) ;
 * ses informations (catégorie, titre, nom d'origine, date) passent dans la query string.
 */
import { z } from "zod";
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_MIME_TYPES,
  LIMITS,
} from "../constraints";
import {
  IsoDate,
  IsoDateTime,
  PaginationQuery,
  safeText,
  Uuid,
} from "../primitives";
import { UserRole } from "./auth";

export const DocumentCategory = z.enum(DOCUMENT_CATEGORIES);
export type DocumentCategory = z.infer<typeof DocumentCategory>;
export const DocumentMimeType = z.enum(DOCUMENT_MIME_TYPES);
export type DocumentMimeType = z.infer<typeof DocumentMimeType>;

const Title = z
  .string({ error: "Obligatoire" })
  .pipe(safeText(LIMITS.documentTitle.max))
  .pipe(z.string().min(LIMITS.documentTitle.min, "Obligatoire"));

/** Date du document (date de l'ordonnance, du bilan…), jamais dans le futur. */
const DocumentDate = IsoDate.refine(
  (d) => d <= new Date().toISOString().slice(0, 10),
  "La date ne peut pas être dans le futur",
);

/** Nom du fichier d'origine, gardé pour le téléchargement : sans chemin ni caractère de contrôle. */
export const DocumentFileName = z
  .string()
  .trim()
  .min(LIMITS.documentFileName.min)
  .max(LIMITS.documentFileName.max)
  // eslint-disable-next-line no-control-regex
  .refine(
    (v) => !/[\u0000-\u001f\u007f/\\]/.test(v),
    "Nom de fichier invalide",
  );

export const UploadDocumentQuery = z.object({
  category: DocumentCategory,
  title: Title,
  fileName: DocumentFileName,
  documentDate: DocumentDate.optional(),
  /** Rattacher le document à un compte rendu de consultation du même dossier (médecin). */
  consultationId: Uuid.optional(),
});
export type UploadDocumentQuery = z.infer<typeof UploadDocumentQuery>;

export const UpdateDocumentRequest = z.object({
  category: DocumentCategory,
  title: Title,
  documentDate: DocumentDate.nullable().default(null),
});
export type UpdateDocumentRequest = z.infer<typeof UpdateDocumentRequest>;
export type UpdateDocumentInput = z.input<typeof UpdateDocumentRequest>;

export const ListDocumentsQuery = PaginationQuery.extend({
  category: DocumentCategory.optional(),
});
export type ListDocumentsQuery = z.infer<typeof ListDocumentsQuery>;

export const DocumentDto = z.object({
  id: Uuid,
  patientId: Uuid,
  category: DocumentCategory,
  title: z.string(),
  fileName: z.string(),
  mimeType: DocumentMimeType,
  sizeBytes: z.number().int(),
  documentDate: IsoDate.nullable(),
  /** Qui l'a déposé : le patient (ou un proche qui gère son dossier) ou le médecin. */
  uploadedByRole: UserRole,
  /** Compte rendu de consultation auquel il est rattaché, sinon null. */
  consultationId: Uuid.nullable(),
  createdAt: IsoDateTime,
});
export type DocumentDto = z.infer<typeof DocumentDto>;

export const DocumentUsageDto = z.object({
  usedBytes: z.number().int(),
  quotaBytes: z.number().int(),
  maxFileBytes: z.number().int(),
});
export type DocumentUsageDto = z.infer<typeof DocumentUsageDto>;

export const DocumentParams = z.object({ id: Uuid, documentId: Uuid });

/** « 850 Ko », « 2,4 Mo », « 1,2 Go » (unités binaires, comme les téléphones). */
export function formatFileSize(bytes: number): string {
  const units =
    getDisplayLocale() === "ar"
      ? (["بايت", "كيلو", "ميغا", "جيغا"] as const)
      : (["octets", "Ko", "Mo", "Go"] as const);
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: digits })} ${units[unit]}`;
}

/** Titre proposé à partir du nom de fichier : sans extension, tirets et soulignés remplacés par des espaces. */
export function titleFromFileName(fileName: string): string {
  const base = fileName
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base || "Document").slice(0, LIMITS.documentTitle.max);
}

/** Format d'un fichier d'après son extension (choix du fichier sur le téléphone ou l'ordinateur). */
export function mimeFromFileName(fileName: string): DocumentMimeType | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  if (ext === "pdf") return "application/pdf";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  return null;
}
