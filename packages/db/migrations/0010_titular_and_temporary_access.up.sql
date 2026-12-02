-- =============================================================================
-- 0010 — Cabinet à un médecin TITULAIRE, accès temporaires (remplaçant, stagiaire)
--
-- - Un seul titulaire (index unique partiel) : c'est son agenda que les patients réservent.
-- - Un remplaçant est un médecin (identité et n° d'inscription propres, pour la traçabilité)
--   qui agit sur l'agenda du titulaire PENDANT sa période d'accès.
-- - Un stagiaire est un compte « intern » : lecture et file d'attente, pendant sa période.
-- =============================================================================

-- Nouvelle valeur : utilisée seulement sous forme de texte dans cette migration
-- (PostgreSQL interdit d'utiliser une valeur d'énumération ajoutée dans la même transaction).
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'intern';

ALTER TABLE users DROP CONSTRAINT ck_users_role_links;
ALTER TABLE users ADD CONSTRAINT ck_users_role_links CHECK (
     (role::text = 'patient' AND patient_id IS NOT NULL AND doctor_id IS NULL)
  OR (role::text = 'doctor'  AND doctor_id  IS NOT NULL AND patient_id IS NULL)
  OR (role::text IN ('admin', 'secretary', 'intern') AND patient_id IS NULL AND doctor_id IS NULL)
);

ALTER TABLE doctors ADD COLUMN is_titular boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX uq_doctors_single_titular ON doctors ((true)) WHERE is_titular;
-- Cabinet existant : son plus ancien médecin actif devient le titulaire.
UPDATE doctors SET is_titular = true
 WHERE id = (SELECT id FROM doctors WHERE is_active ORDER BY created_at, id LIMIT 1);

CREATE TYPE practice_access_kind AS ENUM ('replacement', 'intern');

CREATE TABLE practice_access (
  id          uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid                 NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind        practice_access_kind NOT NULL,
  first_name  person_name          NOT NULL,
  last_name   person_name          NOT NULL,
  -- Jours du cabinet (fuseau du titulaire), bornes incluses.
  starts_on   date                 NOT NULL,
  ends_on     date                 NOT NULL,
  created_by  uuid                 REFERENCES users (id) ON DELETE SET NULL,
  revoked_at  timestamptz,
  created_at  timestamptz          NOT NULL DEFAULT now(),

  CONSTRAINT ck_practice_access_period CHECK (ends_on >= starts_on),
  -- Un accès temporaire reste temporaire : un an au plus, renouvelable.
  CONSTRAINT ck_practice_access_max_length CHECK (ends_on - starts_on <= 366)
);
CREATE INDEX ix_practice_access_user ON practice_access (user_id, starts_on);

-- Fin d'un accès temporaire : motif de révocation des sessions, tracé comme les autres.
ALTER TABLE refresh_tokens DROP CONSTRAINT ck_refresh_tokens_reason;
ALTER TABLE refresh_tokens ADD CONSTRAINT ck_refresh_tokens_reason CHECK (
  revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'password_change', 'admin', 'access_ended')
);
