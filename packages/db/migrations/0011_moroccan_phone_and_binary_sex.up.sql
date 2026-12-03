-- =============================================================================
-- 0011 : téléphone MAROCAIN uniquement (pour le moment), sexe Femme / Homme
-- Miroir de PATTERNS.phoneE164 et SEXES (packages/shared/src/constraints.ts).
-- =============================================================================

-- Le domaine sert à toutes les colonnes de téléphone (patients, contacts d'urgence…).
ALTER DOMAIN phone_e164 DROP CONSTRAINT IF EXISTS phone_e164_check;
ALTER DOMAIN phone_e164 ADD CONSTRAINT phone_e164_check CHECK (VALUE ~ '^\+212[5-7][0-9]{8}$');

-- Valeur retirée du choix : effacée plutôt que refusée (le champ est facultatif).
UPDATE patients SET sex = NULL WHERE sex = 'X';
ALTER TABLE patients DROP CONSTRAINT ck_patients_sex;
ALTER TABLE patients ADD CONSTRAINT ck_patients_sex CHECK (sex IN ('F', 'M'));
