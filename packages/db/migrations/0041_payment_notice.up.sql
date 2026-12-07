-- =============================================================================
-- 0041 · Le patient est remercié de son règlement : « Le cabinet a bien reçu 200 MAD. Il reste
-- 100 MAD à régler. Merci ! » (ou « Tout est réglé »). Notification dans l'application et sur le
-- téléphone ; elle porte sur UN paiement (montant reçu, reste à ce moment-là).
-- =============================================================================

ALTER TABLE notifications ADD COLUMN payment_id uuid REFERENCES payments (id) ON DELETE CASCADE;

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added',
  'rescheduled_by_patient', 'acts_declared',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet',
  'waitlist_offer', 'rescheduled_by_cabinet', 'medical_document_written', 'visit_summary_written', 'payment_received'));

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient',
                                     'family_member_added', 'rescheduled_by_patient', 'acts_declared'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet',
                                        'document_added_by_cabinet', 'waitlist_offer', 'rescheduled_by_cabinet',
                                        'medical_document_written', 'visit_summary_written', 'payment_received'))
);

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_subject;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_subject CHECK (
  CASE
    WHEN kind LIKE 'document\_%'
      THEN document_id IS NOT NULL AND document_category IS NOT NULL AND appointment_id IS NULL
    WHEN kind = 'family_member_added'
      THEN doctor_id IS NULL AND document_id IS NULL AND document_category IS NULL AND appointment_id IS NULL
    WHEN kind = 'medical_document_written'
      THEN doctor_id IS NOT NULL AND medical_document_id IS NOT NULL AND document_id IS NULL
    WHEN kind = 'visit_summary_written'
      THEN doctor_id IS NOT NULL AND consultation_id IS NOT NULL AND document_id IS NULL
    WHEN kind = 'acts_declared'
      THEN doctor_id IS NOT NULL AND invoice_id IS NOT NULL AND document_id IS NULL
    WHEN kind = 'payment_received'
      THEN doctor_id IS NOT NULL AND invoice_id IS NOT NULL AND payment_id IS NOT NULL AND document_id IS NULL
    ELSE doctor_id IS NOT NULL AND document_id IS NULL AND document_category IS NULL
  END
);
