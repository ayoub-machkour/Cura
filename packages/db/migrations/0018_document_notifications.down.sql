DELETE FROM notifications WHERE kind LIKE 'document\_%';
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_subject;
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet'))
);
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet'));
ALTER TABLE notifications
  DROP COLUMN document_category,
  DROP COLUMN document_id,
  ALTER COLUMN doctor_id SET NOT NULL;
