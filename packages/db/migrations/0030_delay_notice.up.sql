-- =============================================================================
-- 0030 : excuses pour le retard
-- Quand une consultation dure nettement plus que prévu, les patients du jour qui attendent (salle
-- d'attente, et rendez-vous des prochaines heures) reçoivent une seule notification d'excuses.
--  - overrun_notice_at : la consultation trop longue a déjà déclenché l'envoi (une fois) ;
--  - delay_notice_at   : ce rendez-vous a déjà reçu des excuses (jamais deux fois le même jour).
-- =============================================================================

ALTER TABLE appointments
  ADD COLUMN overrun_notice_at timestamptz,
  ADD COLUMN delay_notice_at   timestamptz;

-- Recherche des consultations en cours (déjà indexées par statut) : rien de plus à indexer.
