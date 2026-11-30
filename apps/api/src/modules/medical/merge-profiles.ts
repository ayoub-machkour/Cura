/**
 * Fusion de deux profils médicaux lors d'un rapprochement de dossiers — fonction PURE.
 *
 * Principe de prudence : on ne PERD aucune information de santé.
 *  - listes (allergies, maladies, traitements, opérations) : union sans doublon, dossier
 *    historique d'abord ; bornée à la limite autorisée ;
 *  - champs simples : la valeur du dossier historique prime, sinon celle du dossier fusionné ;
 *  - contact d'urgence : nom et téléphone restent associés (jamais mélangés entre dossiers).
 */
import { LIMITS, type UpdateMedicalProfileRequest } from '@cura/shared';

export type MedicalFields = UpdateMedicalProfileRequest;

function union(primary: string[], secondary: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = item.toLocaleLowerCase('fr');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result.slice(0, LIMITS.medicalListMaxItems);
}

export function mergeMedicalProfiles(target: MedicalFields, source: MedicalFields): MedicalFields {
  const contact =
    target.emergencyContactName !== null
      ? { emergencyContactName: target.emergencyContactName, emergencyContactPhone: target.emergencyContactPhone }
      : { emergencyContactName: source.emergencyContactName, emergencyContactPhone: source.emergencyContactPhone };
  return {
    bloodType: target.bloodType ?? source.bloodType,
    allergies: union(target.allergies, source.allergies),
    chronicConditions: union(target.chronicConditions, source.chronicConditions),
    currentMedications: union(target.currentMedications, source.currentMedications),
    pastSurgeries: union(target.pastSurgeries, source.pastSurgeries),
    ...contact,
    notes: target.notes ?? source.notes,
  };
}
