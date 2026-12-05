-- =============================================================================
-- 0020 : accès à l'application patient, traçable et révocable par le cabinet
--
-- - Chaque code d'activation garde QUI l'a utilisé et POUR QUOI (activer le compte du patient,
--   ou rattacher le dossier au compte famille d'un proche) : le cabinet voit dans le dossier qui
--   accède à l'application, grâce à quel code, généré par quel membre du personnel.
-- - Un compte patient désactivé (accès retiré) libère le dossier : le vrai patient peut l'activer
--   avec un nouveau code. Un seul compte ACTIF par dossier (même nom que l'ancienne contrainte,
--   pour garder le message d'erreur).
-- - Journal d'activité : génération d'un code, retrait d'un accès.
-- =============================================================================

ALTER TABLE patient_invitations
  ADD COLUMN used_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN used_for text CONSTRAINT ck_invitations_used_for CHECK (used_for IN ('account', 'family_link')),
  ADD CONSTRAINT ck_invitations_used_for_state CHECK (used_for IS NULL OR used_at IS NOT NULL);

ALTER TABLE users DROP CONSTRAINT uq_users_patient;
CREATE UNIQUE INDEX uq_users_patient ON users (patient_id) WHERE is_active AND patient_id IS NOT NULL;

ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked'));
