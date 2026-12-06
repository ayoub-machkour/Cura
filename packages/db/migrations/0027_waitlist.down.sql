DELETE FROM notifications WHERE kind = 'waitlist_offer';
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'))
);
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'));
DROP TABLE waitlist_offers;
DROP TABLE waitlist_entries;
