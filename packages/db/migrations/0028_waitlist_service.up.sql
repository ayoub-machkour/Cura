-- =============================================================================
-- 0028 : soin souhaité sur une inscription en liste d'attente
-- Inscrit depuis l'application, le patient a déjà choisi son soin : prévenu d'une place, il la
-- réserve en un geste. Inscrit par le cabinet, le soin reste facultatif.
-- =============================================================================

ALTER TABLE waitlist_entries ADD COLUMN appointment_type_id uuid REFERENCES appointment_types (id) ON DELETE SET NULL;
