-- =============================================================================
-- 0044, Fin d'un retard annoncé : le cabinet indique que le retard est rattrapé. L'annonce
-- disparaît alors de la file d'attente (sur tous les postes) et les heures de passage
-- prévues ne sont plus décalées. Qui l'a retirée et quand est gardé.
-- =============================================================================

ALTER TABLE delay_announcements
  ADD COLUMN ended_at timestamptz,
  ADD COLUMN ended_by uuid REFERENCES users (id),
  ADD CONSTRAINT ck_delay_announcements_end CHECK (
    (ended_at IS NULL) = (ended_by IS NULL) AND (ended_at IS NULL OR ended_at >= sent_at)
  );
