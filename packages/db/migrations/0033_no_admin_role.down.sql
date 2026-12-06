ALTER TABLE users DROP CONSTRAINT ck_users_no_admin;
ALTER TABLE refresh_tokens DROP CONSTRAINT ck_refresh_tokens_reason;
UPDATE refresh_tokens SET revoked_reason = 'admin' WHERE revoked_reason = 'practice';
ALTER TABLE refresh_tokens ADD CONSTRAINT ck_refresh_tokens_reason
  CHECK (revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'password_change', 'admin', 'access_ended'));
