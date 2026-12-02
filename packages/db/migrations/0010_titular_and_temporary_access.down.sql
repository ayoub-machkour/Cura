UPDATE refresh_tokens SET revoked_reason = 'admin' WHERE revoked_reason = 'access_ended';
ALTER TABLE refresh_tokens DROP CONSTRAINT ck_refresh_tokens_reason;
ALTER TABLE refresh_tokens ADD CONSTRAINT ck_refresh_tokens_reason CHECK (
  revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'password_change', 'admin')
);
DROP TABLE IF EXISTS practice_access;
DROP TYPE IF EXISTS practice_access_kind;
DROP INDEX IF EXISTS uq_doctors_single_titular;
ALTER TABLE doctors DROP COLUMN IF EXISTS is_titular;

-- Retirer une valeur d'énumération : on recrée le type sans « intern ».
-- Les comptes stagiaires n'existent plus dans le modèle précédent.
DELETE FROM users WHERE role::text = 'intern';
ALTER TABLE users DROP CONSTRAINT ck_users_role_links;
ALTER TYPE user_role RENAME TO user_role_with_intern;
CREATE TYPE user_role AS ENUM ('admin', 'doctor', 'secretary', 'patient');
ALTER TABLE users ALTER COLUMN role TYPE user_role USING role::text::user_role;
ALTER TABLE patient_medical_profile_changes ALTER COLUMN actor_role TYPE user_role USING actor_role::text::user_role;
DROP TYPE user_role_with_intern;
ALTER TABLE users ADD CONSTRAINT ck_users_role_links CHECK (
     (role = 'patient' AND patient_id IS NOT NULL AND doctor_id IS NULL)
  OR (role = 'doctor'  AND doctor_id  IS NOT NULL AND patient_id IS NULL)
  OR (role IN ('admin', 'secretary') AND patient_id IS NULL AND doctor_id IS NULL)
);
