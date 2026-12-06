-- =============================================================================
-- 0024 : compte de l'application BLOQUÉ par le cabinet
-- Un médecin (ou l'administration) suspend le compte d'un patient ou d'un proche qui abuse
-- (images illicites, fichiers sans rapport qui remplissent l'espace…). Le compte ne peut plus se
-- connecter et le sait (motif « suspendu par le cabinet ») ; son dossier médical reste au cabinet.
-- Le blocage se lève à tout moment. Tout est tracé dans le journal d'activité.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN blocked_at     timestamptz,
  ADD COLUMN blocked_reason text CONSTRAINT ck_users_blocked_reason CHECK (blocked_reason IS NULL OR char_length(blocked_reason) BETWEEN 3 AND 300),
  ADD COLUMN blocked_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  -- Un compte bloqué est inactif, avec son motif ; un compte actif n'a pas de blocage.
  ADD CONSTRAINT ck_users_blocked_state CHECK (
    (blocked_at IS NULL AND blocked_reason IS NULL) OR (blocked_at IS NOT NULL AND blocked_reason IS NOT NULL AND NOT is_active));

ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked'));
