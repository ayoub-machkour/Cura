DELETE FROM notifications WHERE kind = 'family_member_added';
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_subject;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_subject CHECK (
  CASE WHEN kind LIKE 'document\_%'
    THEN document_id IS NOT NULL AND document_category IS NOT NULL AND appointment_id IS NULL
    ELSE doctor_id IS NOT NULL AND document_id IS NULL AND document_category IS NULL
  END
);
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'))
);
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'));
