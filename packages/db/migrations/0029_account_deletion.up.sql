-- =============================================================================
-- 0029 : suppression du compte de l'application, à la demande du patient (loi 09-08)
-- La demande n'est PAS immédiate : le compte reste utilisable 30 jours et la suppression peut être
-- annulée (téléphone prêté à un enfant, appui par erreur, compte piraté). À l'échéance, le COMPTE est
-- supprimé : identifiant de connexion, téléphones, sessions, liens avec les proches. Le DOSSIER
-- médical reste au cabinet, qui a l'obligation de le conserver.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN deletion_requested_at timestamptz,
  ADD COLUMN deletion_due_at       timestamptz,
  ADD COLUMN deleted_at            timestamptz,
  ADD CONSTRAINT ck_users_deletion_request CHECK (
    (deletion_requested_at IS NULL) = (deletion_due_at IS NULL)
    AND (deletion_due_at IS NULL OR deletion_due_at > deletion_requested_at)),
  -- Un compte supprimé est inactif et n'a plus de demande en cours.
  ADD CONSTRAINT ck_users_deleted CHECK (deleted_at IS NULL OR (NOT is_active AND deletion_requested_at IS NULL));

CREATE INDEX ix_users_deletion_due ON users (deletion_due_at) WHERE deletion_due_at IS NOT NULL;
