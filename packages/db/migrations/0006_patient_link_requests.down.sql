DROP TABLE IF EXISTS patient_link_requests;
DROP TYPE IF EXISTS link_request_status;
-- Échoue s'il existe des dossiers fusionnés (merged_into renseigné) : voulu, aucune perte de traçabilité.
ALTER TABLE patients DROP CONSTRAINT IF EXISTS ck_patients_merged;
ALTER TABLE patients DROP COLUMN merged_into;
