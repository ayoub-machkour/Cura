/**
 * Fusion de deux profils médicaux lors d'un rapprochement de dossiers, fonction PURE.
 * (Les éléments du profil santé, eux, sont simplement rattachés au dossier conservé.)
 *
 * Principe de prudence : on ne PERD aucune information de santé.
 *  - champs simples : la valeur du dossier historique prime, sinon celle du dossier fusionné ;
 *  - contact d'urgence : nom et téléphone restent associés (jamais mélangés entre dossiers).
 */
import type { UpdateMedicalProfileRequest } from '@cura/shared';

export type MedicalFields = UpdateMedicalProfileRequest;

export function mergeMedicalProfiles(target: MedicalFields, source: MedicalFields): MedicalFields {
  const contact =
    target.emergencyContactName !== null
      ? { emergencyContactName: target.emergencyContactName, emergencyContactPhone: target.emergencyContactPhone }
      : { emergencyContactName: source.emergencyContactName, emergencyContactPhone: source.emergencyContactPhone };
  return {
    bloodType: target.bloodType ?? source.bloodType,
    ...contact,
    notes: target.notes ?? source.notes,
  };
}
