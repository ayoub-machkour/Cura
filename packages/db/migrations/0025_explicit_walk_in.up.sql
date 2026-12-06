-- =============================================================================
-- 0025, Visite sans rendez-vous marquée explicitement (is_walk_in)
-- =============================================================================
-- Jusqu'ici « slot_id NULL » voulait dire « walk-in ». Un rendez-vous annulé ou manqué
-- (statuts définitifs) peut désormais être DÉTACHÉ de son créneau : quand le médecin
-- refait ses horaires, l'ancien créneau est supprimé au lieu de rester bloqué (et de
-- créer un trou dans l'agenda). Le walk-in a donc besoin de son propre marqueur.

ALTER TABLE appointments ADD COLUMN is_walk_in boolean NOT NULL DEFAULT false;
UPDATE appointments SET is_walk_in = true WHERE slot_id IS NULL;

ALTER TABLE appointments DROP CONSTRAINT ck_appointments_walk_in;
-- Un walk-in n'a jamais de créneau et n'existe pas sans heure d'arrivée.
ALTER TABLE appointments ADD CONSTRAINT ck_appointments_walk_in CHECK (
  NOT is_walk_in OR (slot_id IS NULL AND status IN ('checked_in', 'in_consultation', 'completed', 'cancelled', 'no_show'))
);
-- Un rendez-vous sans créneau qui n'est pas un walk-in : seulement annulé ou manqué (détaché).
ALTER TABLE appointments ADD CONSTRAINT ck_appointments_detached CHECK (
  is_walk_in OR slot_id IS NOT NULL OR status IN ('cancelled', 'no_show')
);
