ALTER TABLE activity_log DISABLE TRIGGER trg_activity_log_append_only;
DELETE FROM activity_log WHERE action IN ('medical_document.issued', 'medical_document.cancelled');
ALTER TABLE activity_log ENABLE TRIGGER trg_activity_log_append_only;
ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked',
  'consultation.created', 'consultation.updated'));

DROP TABLE medical_documents;
DROP FUNCTION guard_medical_document();
DROP TABLE doctor_letterheads;
