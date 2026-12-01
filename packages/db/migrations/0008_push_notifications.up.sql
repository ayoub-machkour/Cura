-- =============================================================================
-- 0008 — Notifications push (Expo) en complément de l'email
-- =============================================================================

-- Appareils d'un compte. Un même appareil (jeton) n'appartient qu'à un compte à la fois :
-- s'il change de main (connexion d'un autre compte), il est réattribué.
CREATE TABLE push_tokens (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token         text        NOT NULL CONSTRAINT ck_push_tokens_format CHECK (
                              token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,200}\]$'
                            ),
  platform      text        NOT NULL CONSTRAINT ck_push_tokens_platform CHECK (platform IN ('ios', 'android')),
  -- Désactivé quand Expo signale l'appareil comme désinscrit (application supprimée…).
  disabled_at   timestamptz,
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_push_tokens_token UNIQUE (token)
);
CREATE INDEX ix_push_tokens_user_active ON push_tokens (user_id) WHERE disabled_at IS NULL;

-- Accusés de réception Expo à vérifier (~15 min après l'envoi) : un appareil désinstallé
-- n'est parfois signalé qu'à ce moment-là.
CREATE TABLE push_receipts_pending (
  ticket_id     text        PRIMARY KEY CONSTRAINT ck_push_receipts_ticket CHECK (char_length(ticket_id) BETWEEN 1 AND 200),
  push_token_id uuid        NOT NULL REFERENCES push_tokens (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_push_receipts_created ON push_receipts_pending (created_at);

-- Un rappel part désormais sur plusieurs canaux : le compteur unique devient un compteur par canal.
ALTER TABLE appointment_reminders DROP COLUMN channel;
ALTER TABLE appointment_reminders RENAME COLUMN recipients TO email_recipients;
ALTER TABLE appointment_reminders
  ADD COLUMN push_recipients integer CONSTRAINT ck_reminders_push_recipients CHECK (push_recipients >= 0);
ALTER TABLE appointment_reminders RENAME CONSTRAINT ck_reminders_recipients TO ck_reminders_email_recipients;
