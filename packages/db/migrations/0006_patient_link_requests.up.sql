-- =============================================================================
-- 0006 — Rapprochement des dossiers (inscription libre sans code)
--
-- Un patient s'inscrit librement dans l'app : un nouveau dossier est créé et il
-- réserve aussitôt. S'il était déjà venu au cabinet, le système propose au
-- secrétariat de rapprocher les deux dossiers ; après validation, le compte est
-- rattaché au dossier historique et le dossier créé par l'app est fusionné.
-- =============================================================================

-- Traçabilité de la fusion : un dossier fusionné est archivé (jamais supprimé).
ALTER TABLE patients
  ADD COLUMN merged_into uuid REFERENCES patients (id) ON DELETE RESTRICT,
  ADD CONSTRAINT ck_patients_merged CHECK (merged_into IS NULL OR (deleted_at IS NOT NULL AND merged_into <> id));

CREATE TYPE link_request_status AS ENUM ('pending', 'approved', 'rejected');

CREATE TABLE patient_link_requests (
  id                uuid                PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Dossier créé par l'inscription dans l'app (porte le compte).
  source_patient_id uuid                NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  -- Dossier historique du cabinet.
  target_patient_id uuid                NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  reason            text                NOT NULL CONSTRAINT ck_link_requests_reason CHECK (reason IN ('auto_match', 'staff')),
  status            link_request_status NOT NULL DEFAULT 'pending',
  created_by        uuid                REFERENCES users (id) ON DELETE SET NULL,
  decided_by        uuid                REFERENCES users (id) ON DELETE SET NULL,
  decided_at        timestamptz,
  created_at        timestamptz         NOT NULL DEFAULT now(),

  CONSTRAINT ck_link_requests_distinct CHECK (source_patient_id <> target_patient_id),
  CONSTRAINT ck_link_requests_decision CHECK ((status = 'pending') = (decided_at IS NULL))
);
-- Pas deux demandes en attente pour la même paire de dossiers.
CREATE UNIQUE INDEX uq_link_requests_pending_pair
  ON patient_link_requests (source_patient_id, target_patient_id) WHERE status = 'pending';
-- File de travail du secrétariat (keyset created_at, id).
CREATE INDEX ix_link_requests_pending ON patient_link_requests (created_at, id) WHERE status = 'pending';
