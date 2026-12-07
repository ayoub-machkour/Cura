-- =============================================================================
-- 0037 · Déplacer un rendez-vous en un seul geste (cabinet ou patient dans l'application) :
-- le nouveau rendez-vous garde le lien vers celui qu'il remplace ; la notification dit
-- « déplacé » (et non « annulé » puis « nouveau rendez-vous »).
-- =============================================================================

ALTER TABLE appointments ADD COLUMN rescheduled_from uuid REFERENCES appointments (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX ux_appointments_rescheduled_from ON appointments (rescheduled_from) WHERE rescheduled_from IS NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added',
  'rescheduled_by_patient',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet',
  'waitlist_offer', 'rescheduled_by_cabinet'));

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient',
                                     'family_member_added', 'rescheduled_by_patient'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet',
                                        'document_added_by_cabinet', 'waitlist_offer', 'rescheduled_by_cabinet'))
);

ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'appointment.rescheduled',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked',
  'consultation.created', 'consultation.updated',
  'medical_document.issued', 'medical_document.cancelled',
  'invoice.issued', 'invoice.voided', 'payment.received', 'payment.cancelled'));
