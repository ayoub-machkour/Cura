/**
 * Textes des documents médicaux, en français (langue des documents officiels au Maroc) : mêmes
 * phrases sur la feuille imprimée au cabinet et dans l'application du patient.
 */
import { addDays, formatBirthDate } from "./dates";

interface DocumentPerson {
  firstName: string;
  lastName: string;
  birthDate: string;
  sex: "F" | "M" | null;
}

/** « Madame Amina Benali », « Monsieur Omar Tazi », sans civilité si le sexe n'est pas connu. */
export function patientDesignation(p: DocumentPerson): string {
  const civility = p.sex === "F" ? "Madame " : p.sex === "M" ? "Monsieur " : "";
  return `${civility}${p.firstName} ${p.lastName}`;
}

/** « née le 14/03/1992 » / « né le … » / « né(e) le … ». */
export function bornOn(p: DocumentPerson): string {
  const born = p.sex === "F" ? "née" : p.sex === "M" ? "né" : "né(e)";
  return `${born} le ${formatBirthDate(p.birthDate)}`;
}

/** Dernier jour d'un arrêt de N jours commençant le `startsOn` (inclus). */
export const sickLeaveEndsOn = (startsOn: string, days: number) =>
  addDays(startsOn, days - 1);

/** Le texte d'un arrêt de travail, tel qu'il est imprimé et montré au patient. */
export function sickLeaveText(
  content: {
    startsOn: string;
    days: number;
    outings: "allowed" | "not_allowed";
  },
  patient: DocumentPerson,
  doctorName: string,
): string[] {
  const days = `${content.days} jour${content.days > 1 ? "s" : ""}`;
  return [
    `Je soussigné(e), Dr ${doctorName}, certifie avoir examiné ce jour ${patientDesignation(patient)}, ${bornOn(patient)}, et que son état de santé nécessite un arrêt de travail de ${days}, du ${formatBirthDate(content.startsOn)} au ${formatBirthDate(sickLeaveEndsOn(content.startsOn, content.days))} inclus, sauf complications.`,
    content.outings === "allowed"
      ? "Sorties autorisées."
      : "Sorties non autorisées.",
  ];
}
