ALTER TABLE patients DROP CONSTRAINT ck_patients_sex;
ALTER TABLE patients ADD CONSTRAINT ck_patients_sex CHECK (sex IN ('F', 'M', 'X'));

ALTER DOMAIN phone_e164 DROP CONSTRAINT IF EXISTS phone_e164_check;
ALTER DOMAIN phone_e164 ADD CONSTRAINT phone_e164_check CHECK (VALUE ~ '^\+[1-9][0-9]{6,14}$');
