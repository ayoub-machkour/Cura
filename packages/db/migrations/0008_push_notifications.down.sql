ALTER TABLE appointment_reminders RENAME CONSTRAINT ck_reminders_email_recipients TO ck_reminders_recipients;
ALTER TABLE appointment_reminders DROP COLUMN IF EXISTS push_recipients;
ALTER TABLE appointment_reminders RENAME COLUMN email_recipients TO recipients;
ALTER TABLE appointment_reminders
  ADD COLUMN channel text NOT NULL DEFAULT 'email' CONSTRAINT ck_reminders_channel CHECK (channel IN ('email'));
DROP TABLE IF EXISTS push_receipts_pending;
DROP TABLE IF EXISTS push_tokens;
