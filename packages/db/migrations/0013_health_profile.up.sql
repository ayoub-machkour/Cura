-- =============================================================================
-- 0013 : profil santé structuré (façon carnet de santé)
-- Miroir de HEALTH_ENTRY_KINDS, CONDITION_STATUSES, FAMILY_RELATIVES, TOBACCO_HABITS,
-- ALCOHOL_HABITS, ACTIVITY_LEVELS et LIMITS.health* / heightCm / weightKg
-- (packages/shared/src/constraints.ts).
--
-- Les anciennes listes de texte du profil médical (allergies, maladies chroniques, traitements,
-- opérations) deviennent des éléments structurés ; leur contenu est repris tel quel.
-- =============================================================================

CREATE TABLE health_entries (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  uuid        NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  kind        text        NOT NULL CONSTRAINT ck_health_entries_kind CHECK (
                kind IN ('condition', 'medication', 'allergy', 'family_history', 'surgery', 'vaccine')),
  label       safe_text   NOT NULL CONSTRAINT ck_health_entries_label CHECK (
                label = btrim(label) AND char_length(label) BETWEEN 1 AND 120),
  -- Date d'un événement : souvent seule l'année est connue.
  year        smallint    CONSTRAINT ck_health_entries_year CHECK (year BETWEEN 1900 AND 2100),
  month       smallint    CONSTRAINT ck_health_entries_month CHECK (month BETWEEN 1 AND 12),
  status      text        CONSTRAINT ck_health_entries_status_value CHECK (status IN ('active', 'remission', 'resolved')),
  relative    text        CONSTRAINT ck_health_entries_relative_value CHECK (
                relative IN ('mother', 'father', 'sibling', 'grandparent', 'child', 'other')),
  detail      safe_text   CONSTRAINT ck_health_entries_detail CHECK (
                detail = btrim(detail) AND char_length(detail) BETWEEN 1 AND 500),
  created_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
  updated_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_health_entries_month_needs_year CHECK (month IS NULL OR year IS NOT NULL),
  -- État : obligatoire pour un antécédent médical, interdit ailleurs. Idem pour le membre de la famille.
  CONSTRAINT ck_health_entries_status CHECK ((kind = 'condition') = (status IS NOT NULL)),
  CONSTRAINT ck_health_entries_relative CHECK ((kind = 'family_history') = (relative IS NOT NULL))
);
CREATE INDEX ix_health_entries_patient ON health_entries (patient_id, kind, created_at);

CREATE TABLE patient_lifestyle (
  patient_id  uuid        PRIMARY KEY REFERENCES patients (id) ON DELETE RESTRICT,
  tobacco     text        CONSTRAINT ck_lifestyle_tobacco CHECK (tobacco IN ('never', 'former', 'current')),
  alcohol     text        CONSTRAINT ck_lifestyle_alcohol CHECK (alcohol IN ('never', 'occasional', 'regular')),
  activity    text        CONSTRAINT ck_lifestyle_activity CHECK (activity IN ('never', 'weekly_1_2', 'weekly_3_4', 'weekly_5_plus')),
  updated_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Historique des mesures : suivre l'évolution (croissance d'un enfant, poids).
CREATE TABLE patient_measurements (
  id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  uuid         NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  measured_on date         NOT NULL CONSTRAINT ck_measurements_date CHECK (measured_on >= DATE '1900-01-01'),
  height_cm   numeric(4,1) CONSTRAINT ck_measurements_height CHECK (height_cm BETWEEN 20 AND 260),
  weight_kg   numeric(4,1) CONSTRAINT ck_measurements_weight CHECK (weight_kg BETWEEN 0.5 AND 400),
  created_by  uuid         REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_measurements_something CHECK (height_cm IS NOT NULL OR weight_kg IS NOT NULL)
);
CREATE INDEX ix_measurements_patient ON patient_measurements (patient_id, measured_on DESC, created_at DESC);

-- Reprise des anciennes listes, dans leur ordre de saisie. Une maladie chronique est « en cours ».
INSERT INTO health_entries (patient_id, kind, label, status, created_by, updated_by, created_at, updated_at)
SELECT p.patient_id, l.kind, e.item, CASE WHEN l.kind = 'condition' THEN 'active' END,
       p.updated_by, p.updated_by, p.updated_at + e.n * interval '1 microsecond', p.updated_at
  FROM patient_medical_profiles p
 CROSS JOIN LATERAL (VALUES
         ('condition', p.chronic_conditions),
         ('medication', p.current_medications),
         ('allergy', p.allergies),
         ('surgery', p.past_surgeries)) AS l(kind, items)
 CROSS JOIN LATERAL unnest(l.items) WITH ORDINALITY AS e(item, n);

ALTER TABLE patient_medical_profiles
  DROP COLUMN allergies,
  DROP COLUMN chronic_conditions,
  DROP COLUMN current_medications,
  DROP COLUMN past_surgeries;
DROP FUNCTION is_clean_text_list(text[], integer, integer);
