-- =============================================================================
-- 0014 : documents du dossier patient (ordonnances, analyses, imagerie…)
-- Miroir de DOCUMENT_CATEGORIES, DOCUMENT_MIME_TYPES et LIMITS.document*
-- (packages/shared/src/constraints.ts).
--
-- Le fichier lui-même est sur le disque de l'API, sous un chemin fait UNIQUEMENT d'identifiants
-- (storage_key = <dossier>/<document>) : aucun nom de patient ni nom de fichier choisi par
-- l'utilisateur n'arrive jamais dans un chemin. Le nom d'origine est gardé ici, pour le téléchargement.
-- =============================================================================

CREATE TABLE patient_documents (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id        uuid        NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  category          text        NOT NULL CONSTRAINT ck_patient_documents_category CHECK (
                      category IN ('prescription', 'lab_result', 'imaging', 'report', 'certificate', 'other')),
  title             safe_text   NOT NULL CONSTRAINT ck_patient_documents_title CHECK (
                      title = btrim(title) AND char_length(title) BETWEEN 1 AND 120),
  file_name         text        NOT NULL CONSTRAINT ck_patient_documents_file_name CHECK (
                      file_name = btrim(file_name) AND char_length(file_name) BETWEEN 1 AND 255
                      -- Ni caractère de contrôle, ni « / », ni « \ » (chr(92)) : jamais un chemin.
                      AND file_name !~ '[[:cntrl:]/]' AND strpos(file_name, chr(92)) = 0),
  mime_type         text        NOT NULL CONSTRAINT ck_patient_documents_mime CHECK (
                      mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  -- 30 Mo au plus par fichier.
  size_bytes        bigint      NOT NULL CONSTRAINT ck_patient_documents_size CHECK (size_bytes BETWEEN 1 AND 31457280),
  sha256            text        NOT NULL CONSTRAINT ck_patient_documents_sha256 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key       text        NOT NULL CONSTRAINT uq_patient_documents_storage_key UNIQUE
                                CONSTRAINT ck_patient_documents_storage_key CHECK (
                                  storage_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  document_date     date        CONSTRAINT ck_patient_documents_date CHECK (document_date >= DATE '1900-01-01'),
  uploaded_by       uuid        REFERENCES users (id) ON DELETE SET NULL,
  uploaded_by_role  text        NOT NULL CONSTRAINT ck_patient_documents_role CHECK (
                      uploaded_by_role IN ('admin', 'doctor', 'secretary', 'patient', 'intern')),
  -- À la milliseconde : la valeur renvoyée au client (curseur de pagination) est exacte.
  created_at        timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Liste du dossier, plus récents d'abord (pagination keyset), et somme des tailles (quota).
CREATE INDEX ix_patient_documents_patient ON patient_documents (patient_id, created_at DESC, id DESC) INCLUDE (size_bytes);
