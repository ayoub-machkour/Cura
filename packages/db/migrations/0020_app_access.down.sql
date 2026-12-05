-- Le journal est en ajout seul : le trigger est suspendu le temps de retirer les nouvelles actions.
ALTER TABLE activity_log DISABLE TRIGGER trg_activity_log_append_only;
DELETE FROM activity_log WHERE action IN ('invitation.created', 'app_access.revoked');
ALTER TABLE activity_log ENABLE TRIGGER trg_activity_log_append_only;
ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated'));

DROP INDEX uq_users_patient;
ALTER TABLE users ADD CONSTRAINT uq_users_patient UNIQUE (patient_id);

ALTER TABLE patient_invitations
  DROP CONSTRAINT ck_invitations_used_for_state,
  DROP COLUMN used_for,
  DROP COLUMN used_by;
