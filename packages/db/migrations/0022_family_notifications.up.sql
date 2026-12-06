-- =============================================================================
-- 0022 : notification « proche ajouté depuis l'application »
-- Un patient ajoute un proche (nouveau dossier) ou rattache un dossier déjà suivi (code du guichet) :
-- tout le cabinet est prévenu (aucune donnée de santé), pour vérifier l'identité ou un doublon.
-- Ni médecin, ni rendez-vous, ni document.
-- =============================================================================

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'));

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'))
);

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_subject;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_subject CHECK (
  CASE
    WHEN kind LIKE 'document\_%'
      THEN document_id IS NOT NULL AND document_category IS NOT NULL AND appointment_id IS NULL
    WHEN kind = 'family_member_added'
      THEN doctor_id IS NULL AND document_id IS NULL AND document_category IS NULL AND appointment_id IS NULL
    ELSE doctor_id IS NOT NULL AND document_id IS NULL AND document_category IS NULL
  END
);
