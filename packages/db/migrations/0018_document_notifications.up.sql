-- =============================================================================
-- 0018 : notifications de documents
--  - le médecin ajoute un document au dossier → le patient (et les proches qui gèrent son dossier) ;
--  - le patient ajoute un document → les soignants du cabinet (jamais le secrétariat : donnée de santé).
-- Un document n'appartient pas à un médecin : doctor_id devient facultatif pour ces notifications.
-- La notification disparaît avec le document (aucune trace d'un document supprimé).
-- =============================================================================

ALTER TABLE notifications
  ALTER COLUMN doctor_id DROP NOT NULL,
  ADD COLUMN document_id uuid REFERENCES patient_documents (id) ON DELETE CASCADE,
  ADD COLUMN document_category text;

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'));

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet'))
);

-- Rendez-vous : un médecin ; document : le document et sa catégorie, sans médecin obligatoire.
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_subject CHECK (
  CASE WHEN kind LIKE 'document\_%'
    THEN document_id IS NOT NULL AND document_category IS NOT NULL AND appointment_id IS NULL
    ELSE doctor_id IS NOT NULL AND document_id IS NULL AND document_category IS NULL
  END
);
