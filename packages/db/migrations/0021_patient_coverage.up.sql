-- Couverture médicale du patient (type seulement, jamais de numéro d'immatriculation).
-- NULL : non renseignée ; 'none' : le patient n'a pas de couverture.
-- Miroir de PATIENT_COVERAGES (packages/shared/src/constraints.ts).
ALTER TABLE patients
  ADD COLUMN coverage text
  CONSTRAINT ck_patients_coverage CHECK (coverage IN ('cnops', 'cnss', 'amo_tadamon', 'far', 'private', 'none'));
