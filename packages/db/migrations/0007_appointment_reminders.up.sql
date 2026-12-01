-- =============================================================================
-- 0007 — Rappels de rendez-vous (J-1 et H-2)
--
-- Les rappels sont créés dans la MÊME transaction que la réservation (aucun rappel
-- perdu, aucun rappel fantôme) et envoyés par un worker :
--   pending → sending (bail) → sent | failed (après plusieurs essais)
--   pending → cancelled (RDV annulé) | skipped (RDV plus d'actualité, aucun destinataire…)
-- =============================================================================

CREATE TYPE reminder_kind AS ENUM ('day_before', 'two_hours_before');
CREATE TYPE reminder_status AS ENUM ('pending', 'sending', 'sent', 'failed', 'cancelled', 'skipped');

CREATE TABLE appointment_reminders (
  id             uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid            NOT NULL REFERENCES appointments (id) ON DELETE RESTRICT,
  kind           reminder_kind   NOT NULL,
  channel        text            NOT NULL DEFAULT 'email' CONSTRAINT ck_reminders_channel CHECK (channel IN ('email')),
  -- Prochaine tentative (heure prévue, puis repoussée en cas d'échec).
  due_at         timestamptz     NOT NULL,
  status         reminder_status NOT NULL DEFAULT 'pending',
  attempts       integer         NOT NULL DEFAULT 0 CONSTRAINT ck_reminders_attempts CHECK (attempts BETWEEN 0 AND 20),
  -- Bail d'envoi : un worker arrêté en plein envoi rend la main à son expiration.
  lease_until    timestamptz,
  sent_at        timestamptz,
  recipients     integer         CONSTRAINT ck_reminders_recipients CHECK (recipients >= 0),
  skip_reason    text            CONSTRAINT ck_reminders_skip_reason CHECK (
                                   skip_reason IN ('no_recipient', 'appointment_inactive', 'too_late')
                                 ),
  last_error     text            CONSTRAINT ck_reminders_last_error CHECK (char_length(last_error) <= 500),
  created_at     timestamptz     NOT NULL DEFAULT now(),
  updated_at     timestamptz     NOT NULL DEFAULT now(),

  CONSTRAINT uq_reminders_appointment_kind UNIQUE (appointment_id, kind),
  CONSTRAINT ck_reminders_sent CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT ck_reminders_lease CHECK ((status = 'sending') = (lease_until IS NOT NULL)),
  CONSTRAINT ck_reminders_skipped CHECK ((status = 'skipped') = (skip_reason IS NOT NULL))
);

-- File de travail du worker : uniquement les rappels à traiter.
CREATE INDEX ix_reminders_due ON appointment_reminders (due_at) WHERE status = 'pending';
CREATE INDEX ix_reminders_leased ON appointment_reminders (lease_until) WHERE status = 'sending';

CREATE TRIGGER trg_reminders_updated_at BEFORE UPDATE ON appointment_reminders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
