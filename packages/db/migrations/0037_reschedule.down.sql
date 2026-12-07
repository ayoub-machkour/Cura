ALTER TABLE activity_log DISABLE TRIGGER trg_activity_log_append_only;
DELETE FROM activity_log WHERE action = 'appointment.rescheduled';
ALTER TABLE activity_log ENABLE TRIGGER trg_activity_log_append_only;
ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked',
  'consultation.created', 'consultation.updated',
  'medical_document.issued', 'medical_document.cancelled',
  'invoice.issued', 'invoice.voided', 'payment.received', 'payment.cancelled'));

DELETE FROM notifications WHERE kind IN ('rescheduled_by_patient', 'rescheduled_by_cabinet');
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet', 'waitlist_offer'))
);
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet',
  'waitlist_offer'));

DROP INDEX ux_appointments_rescheduled_from;
ALTER TABLE appointments DROP COLUMN rescheduled_from;
