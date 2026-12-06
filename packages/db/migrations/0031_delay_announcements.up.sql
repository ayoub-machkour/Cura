-- =============================================================================
-- 0031 : retard annoncé par le cabinet
-- La secrétaire (ou le médecin) prévient d'un clic les patients du jour : « le médecin aura environ
-- 30 minutes de retard ». Chaque annonce est gardée : elle s'affiche sur la file d'attente (heure,
-- durée, nombre de patients prévenus) et empêche un double envoi par erreur.
-- =============================================================================

CREATE TABLE delay_announcements (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id   uuid        NOT NULL REFERENCES doctors (id),
  minutes     smallint    NOT NULL CONSTRAINT ck_delay_announcements_minutes CHECK (minutes BETWEEN 5 AND 240),
  notified    integer     NOT NULL CONSTRAINT ck_delay_announcements_notified CHECK (notified >= 0),
  sent_by     uuid        NOT NULL REFERENCES users (id),
  sent_at     timestamptz NOT NULL
);

CREATE INDEX ix_delay_announcements_doctor ON delay_announcements (doctor_id, sent_at DESC);
