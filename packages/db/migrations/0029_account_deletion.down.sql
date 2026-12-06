DROP INDEX ix_users_deletion_due;
ALTER TABLE users DROP CONSTRAINT ck_users_deleted, DROP CONSTRAINT ck_users_deletion_request,
  DROP COLUMN deleted_at, DROP COLUMN deletion_due_at, DROP COLUMN deletion_requested_at;
