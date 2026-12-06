-- =============================================================================
-- 0032 : jours de fermeture du cabinet
--  - closures : congés, formations, absences du médecin (période du ... au ..., dates du cabinet) ;
--  - holiday_openings : jour férié où le cabinet travaille quand même (par défaut, un jour férié
--    marocain est fermé ; la liste des jours fériés est calculée par l'API, pas stockée).
-- Un jour fermé n'a aucun créneau proposé, ni en ligne ni au guichet.
-- =============================================================================

CREATE TABLE closures (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id   uuid        NOT NULL REFERENCES doctors (id),
  from_date   date        NOT NULL,
  to_date     date        NOT NULL,
  reason      text        NOT NULL CONSTRAINT ck_closures_reason CHECK (reason IN ('leave', 'training', 'unavailable', 'holiday', 'other')),
  note        safe_text   CONSTRAINT ck_closures_note CHECK (note = btrim(note) AND char_length(note) BETWEEN 1 AND 200),
  created_by  uuid        NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_closures_period CHECK (from_date <= to_date AND to_date - from_date <= 366)
);
CREATE INDEX ix_closures_doctor ON closures (doctor_id, to_date);

CREATE TABLE holiday_openings (
  doctor_id   uuid        NOT NULL REFERENCES doctors (id),
  day         date        NOT NULL,
  created_by  uuid        NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doctor_id, day)
);
