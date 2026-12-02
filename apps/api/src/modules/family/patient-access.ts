/**
 * Règle d'accès UNIQUE aux dossiers et rendez-vous, utilisée par tous les modules.
 *
 *  - patient    : son propre dossier + les proches rattachés à son compte famille ;
 *  - médecin    : les dossiers du cabinet ; pour agir sur un RDV, uniquement ceux de SON agenda ;
 *  - secrétariat / admin : tout le cabinet ;
 *  - stagiaire  : consultation (agenda, file, dossiers) ; ses actions sont bornées par les routes.
 *
 * Hors périmètre, les appelants répondent 404 : on ne révèle pas l'existence d'une donnée.
 */
import type { AuthPrincipal } from '../../common/security/tokens';
import type { FamilyRepository } from './family.repository';

export class PatientAccess {
  constructor(private readonly family: FamilyRepository) {}

  /** Dossiers qu'un patient gère : le sien puis ceux de ses proches. Vide pour le personnel. */
  async managedPatientIds(principal: AuthPrincipal): Promise<string[]> {
    if (principal.role !== 'patient' || !principal.pid) return [];
    return [principal.pid, ...(await this.family.dependentIds(principal.sub))];
  }

  async canAccessPatient(principal: AuthPrincipal, patientId: string): Promise<boolean> {
    if (principal.role !== 'patient') return true;
    if (principal.pid === patientId) return true;
    return this.family.isGuardian(principal.sub, patientId);
  }

  /**
   * Données de santé (profil médical) : le MÉDECIN et le patient (ou le proche qui gère son dossier).
   * Ni le secrétariat (personnel qui change) ni l'admin (rôle technique) : moindre privilège.
   * Le STAGIAIRE lit (formation), sans jamais modifier.
   * Retourne 'forbidden' pour un rôle non habilité (403 assumé), 'hidden' hors périmètre (404).
   */
  async medicalAccess(principal: AuthPrincipal, patientId: string, mode: 'read' | 'write' = 'read'): Promise<'allowed' | 'forbidden' | 'hidden'> {
    switch (principal.role) {
      case 'doctor':
        return 'allowed';
      case 'intern':
        return mode === 'read' ? 'allowed' : 'forbidden';
      case 'patient':
        return (await this.canAccessPatient(principal, patientId)) ? 'allowed' : 'hidden';
      case 'secretary':
      case 'admin':
        return 'forbidden';
    }
  }

  async canActOnAppointment(principal: AuthPrincipal, appt: { patientId: string; doctorId: string }): Promise<boolean> {
    switch (principal.role) {
      case 'patient':
        return this.canAccessPatient(principal, appt.patientId);
      case 'doctor':
        return principal.did !== null && appt.doctorId === principal.did;
      case 'secretary':
      case 'admin':
      case 'intern':
        return true;
    }
  }
}
