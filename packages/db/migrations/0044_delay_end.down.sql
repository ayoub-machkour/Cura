ALTER TABLE delay_announcements
  DROP CONSTRAINT IF EXISTS ck_delay_announcements_end,
  DROP COLUMN IF EXISTS ended_by,
  DROP COLUMN IF EXISTS ended_at;
