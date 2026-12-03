/**
 * Accès aux DONNÉES DE SANTÉ d'un dossier (profil médical et profil santé), règle unique :
 *  - médecin : lecture et écriture ; stagiaire : lecture seule ;
 *  - patient : son dossier et ceux des proches qu'il gère ;
 *  - secrétariat, administration : jamais.
 * Rôle non habilité → 403 ; dossier hors périmètre ou inexistant → 404 (son existence n'est pas révélée).
 */
import { ForbiddenError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { AppLogger } from '../../infra/logger';
import type { PatientAccess } from '../family/patient-access';

export interface HealthDataGuardDeps {
  access: PatientAccess;
  patientExists: (patientId: string) => Promise<boolean>;
  logger: AppLogger;
}

export async function assertHealthDataAccess(
  deps: HealthDataGuardDeps,
  patientId: string,
  principal: AuthPrincipal,
  mode: 'read' | 'write' = 'read',
): Promise<void> {
  const access = await deps.access.medicalAccess(principal, patientId, mode);
  if (access === 'forbidden') {
    deps.logger.warn({ event: 'medical_profile.access_denied', patientId, actorId: principal.sub, role: principal.role }, 'medical access denied');
    throw new ForbiddenError(
      principal.role === 'intern' ? 'Le profil médical est en lecture seule pour un stagiaire.' : 'Le profil médical est réservé au médecin et au patient.',
    );
  }
  if (access === 'hidden' || !(await deps.patientExists(patientId))) throw new NotFoundError('Patient');
}
