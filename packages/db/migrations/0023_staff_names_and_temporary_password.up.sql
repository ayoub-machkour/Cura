-- =============================================================================
-- 0023 : nom du personnel et mot de passe temporaire
--  - une secrétaire a un nom (affiché dans son espace de travail, dans l'équipe, dans le journal) ;
--  - un mot de passe donné par le médecin (création, réinitialisation) est TEMPORAIRE : la personne
--    choisit le sien à la connexion suivante, avant toute autre action.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN first_name text CONSTRAINT ck_users_first_name CHECK (first_name IS NULL OR char_length(first_name) BETWEEN 1 AND 80),
  ADD COLUMN last_name  text CONSTRAINT ck_users_last_name  CHECK (last_name  IS NULL OR char_length(last_name)  BETWEEN 1 AND 80),
  ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;
