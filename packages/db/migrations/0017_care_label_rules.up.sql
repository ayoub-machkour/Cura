-- =============================================================================
-- 0017 : nom d'un soin plus strict
-- Miroir de LIMITS.appointmentTypeLabel et PATTERNS.hasLetter (packages/shared/src/constraints.ts).
--
-- 2 à 60 caractères (il s'affiche dans l'agenda, la file et les listes) et au moins une
-- lettre, latine ou arabe : « 0000… » ou « --- » ne sont plus des noms de soin.
-- Aucune donnée n'est modifiée en silence : si un soin existant ne respecte pas la règle,
-- la migration s'arrête et le nomme ; renommez-le (ou supprimez-le) puis relancez.
-- =============================================================================

DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(code, ', ') INTO bad
    FROM appointment_types
   WHERE char_length(label) NOT BETWEEN 2 AND 60 OR label !~ '[[:alpha:]]';
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Soins dont le nom ne respecte pas la nouvelle règle (2 à 60 caractères, au moins une lettre) : %', bad;
  END IF;
END $$;

ALTER TABLE appointment_types DROP CONSTRAINT ck_appointment_types_label;
ALTER TABLE appointment_types ADD CONSTRAINT ck_appointment_types_label CHECK (
  label = btrim(label) AND char_length(label) BETWEEN 2 AND 60 AND label ~ '[[:alpha:]]'
);
