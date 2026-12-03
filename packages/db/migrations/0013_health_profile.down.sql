-- Retour aux listes de texte du profil médical. Les sortes sans équivalent (antécédents familiaux,
-- vaccins), les dates, états et précisions, les habitudes de vie et les mesures ne peuvent pas
-- y être représentés : ils sont perdus. Chaque liste garde au plus 30 éléments (ancienne limite).

CREATE FUNCTION is_clean_text_list(items text[], max_items integer, max_len integer)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT cardinality(items) <= max_items
     AND NOT EXISTS (
       SELECT 1 FROM unnest(items) AS e
        WHERE e IS NULL OR e <> btrim(e) OR char_length(e) NOT BETWEEN 1 AND max_len OR e ~ '<[a-zA-Z/!?]'
     )
$$;

ALTER TABLE patient_medical_profiles
  ADD COLUMN allergies           text[] NOT NULL DEFAULT '{}' CONSTRAINT ck_profile_allergies   CHECK (is_clean_text_list(allergies, 30, 120)),
  ADD COLUMN chronic_conditions  text[] NOT NULL DEFAULT '{}' CONSTRAINT ck_profile_conditions  CHECK (is_clean_text_list(chronic_conditions, 30, 120)),
  ADD COLUMN current_medications text[] NOT NULL DEFAULT '{}' CONSTRAINT ck_profile_medications CHECK (is_clean_text_list(current_medications, 30, 120)),
  ADD COLUMN past_surgeries      text[] NOT NULL DEFAULT '{}' CONSTRAINT ck_profile_surgeries   CHECK (is_clean_text_list(past_surgeries, 30, 120));

WITH lists AS (
  SELECT patient_id,
         (array_agg(label ORDER BY created_at) FILTER (WHERE kind = 'allergy'))[1:30]    AS allergies,
         (array_agg(label ORDER BY created_at) FILTER (WHERE kind = 'condition'))[1:30]  AS conditions,
         (array_agg(label ORDER BY created_at) FILTER (WHERE kind = 'medication'))[1:30] AS medications,
         (array_agg(label ORDER BY created_at) FILTER (WHERE kind = 'surgery'))[1:30]    AS surgeries
    FROM health_entries
   WHERE kind IN ('allergy', 'condition', 'medication', 'surgery')
   GROUP BY patient_id
)
INSERT INTO patient_medical_profiles (patient_id, allergies, chronic_conditions, current_medications, past_surgeries)
SELECT patient_id, coalesce(allergies, '{}'), coalesce(conditions, '{}'), coalesce(medications, '{}'), coalesce(surgeries, '{}')
  FROM lists
ON CONFLICT (patient_id) DO UPDATE SET
  allergies = EXCLUDED.allergies,
  chronic_conditions = EXCLUDED.chronic_conditions,
  current_medications = EXCLUDED.current_medications,
  past_surgeries = EXCLUDED.past_surgeries;

DROP TABLE patient_measurements;
DROP TABLE patient_lifestyle;
DROP TABLE health_entries;
