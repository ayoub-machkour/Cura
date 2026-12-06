-- Les rendez-vous détachés n'ont plus de créneau : ils ne peuvent pas redevenir « sur créneau ».
-- Ils restent sans créneau (et seraient alors lus comme des walk-ins annulés/manqués).
ALTER TABLE appointments DROP CONSTRAINT ck_appointments_detached;
ALTER TABLE appointments DROP CONSTRAINT ck_appointments_walk_in;
ALTER TABLE appointments ADD CONSTRAINT ck_appointments_walk_in CHECK (
  slot_id IS NOT NULL OR status IN ('checked_in', 'in_consultation', 'completed', 'cancelled', 'no_show')
);
ALTER TABLE appointments DROP COLUMN is_walk_in;
