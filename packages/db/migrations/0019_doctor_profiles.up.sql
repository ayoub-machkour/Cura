-- =============================================================================
-- 0019 : profil public du médecin et de son cabinet
-- Présentation, langues, couvertures acceptées, diplômes et expériences, adresse et position
-- exacte (itinéraire). Informations publiques et factuelles. Miroir de doctor-profile.ts (@cura/shared).
-- =============================================================================

CREATE TABLE doctor_profiles (
  doctor_id         uuid        PRIMARY KEY REFERENCES doctors (id) ON DELETE CASCADE,
  bio               text,
  languages         text[]      NOT NULL DEFAULT '{}',
  insurances        text[]      NOT NULL DEFAULT '{}',
  cabinet_address   text,
  cabinet_city      text,
  cabinet_access    text,
  cabinet_phone     text,
  latitude          numeric(8, 6),
  longitude         numeric(9, 6),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ck_doctor_profiles_bio CHECK (bio IS NULL OR (bio = btrim(bio) AND char_length(bio) BETWEEN 1 AND 600 AND bio !~ '<[a-zA-Z/!?]')),
  CONSTRAINT ck_doctor_profiles_languages CHECK (languages <@ ARRAY['ar', 'ber', 'fr', 'en', 'es']::text[]),
  CONSTRAINT ck_doctor_profiles_insurances CHECK (insurances <@ ARRAY['cnops', 'cnss', 'amo_tadamon', 'far', 'private']::text[]),
  CONSTRAINT ck_doctor_profiles_address CHECK (cabinet_address IS NULL OR (char_length(cabinet_address) BETWEEN 5 AND 200 AND cabinet_address !~ '<[a-zA-Z/!?]')),
  CONSTRAINT ck_doctor_profiles_city CHECK (cabinet_city IS NULL OR (char_length(cabinet_city) BETWEEN 2 AND 80 AND cabinet_city !~ '<[a-zA-Z/!?]')),
  CONSTRAINT ck_doctor_profiles_access CHECK (cabinet_access IS NULL OR (char_length(cabinet_access) BETWEEN 1 AND 200 AND cabinet_access !~ '<[a-zA-Z/!?]')),
  CONSTRAINT ck_doctor_profiles_phone CHECK (cabinet_phone IS NULL OR cabinet_phone ~ '^\+212[5-7][0-9]{8}$'),
  -- Position complète ou absente, jamais à moitié (NULL ne fait jamais échouer un CHECK : explicite).
  CONSTRAINT ck_doctor_profiles_location CHECK (
    (latitude IS NULL) = (longitude IS NULL)
    AND (latitude IS NULL OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
  )
);
CREATE TRIGGER trg_doctor_profiles_updated_at BEFORE UPDATE ON doctor_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE doctor_credentials (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id     uuid        NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  position      smallint    NOT NULL,
  kind          text        NOT NULL CONSTRAINT ck_doctor_credentials_kind CHECK (kind IN ('diploma', 'experience')),
  title         text        NOT NULL,
  institution   text,
  start_year    smallint,
  end_year      smallint,

  CONSTRAINT uq_doctor_credentials_position UNIQUE (doctor_id, position),
  CONSTRAINT ck_doctor_credentials_position CHECK (position BETWEEN 0 AND 19),
  CONSTRAINT ck_doctor_credentials_title CHECK (char_length(title) BETWEEN 2 AND 120 AND title !~ '<[a-zA-Z/!?]'),
  CONSTRAINT ck_doctor_credentials_institution CHECK (institution IS NULL OR (char_length(institution) BETWEEN 1 AND 120 AND institution !~ '<[a-zA-Z/!?]')),
  CONSTRAINT ck_doctor_credentials_years CHECK (
    (start_year IS NULL OR start_year BETWEEN 1950 AND 2100)
    AND (end_year IS NULL OR end_year BETWEEN 1950 AND 2100)
    AND (start_year IS NULL OR end_year IS NULL OR end_year >= start_year)
  )
);
