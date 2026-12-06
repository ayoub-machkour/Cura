-- =============================================================================
-- 0033 : plus de compte administrateur
-- Le médecin titulaire administre son cabinet (équipe, créneaux, soins, profil). Le rôle « admin »
-- disparaît de l'application. L'historique ne se réécrit pas (journal d'activité, changements de
-- statut des rendez-vous) : les anciens comptes administrateur restent en base pour que leurs
-- actions passées gardent un auteur, mais ils sont désactivés à jamais, sans aucune session.
-- =============================================================================

-- Motif de révocation « admin » : c'est le cabinet (le médecin) qui coupe l'accès.
ALTER TABLE refresh_tokens DROP CONSTRAINT ck_refresh_tokens_reason;
UPDATE refresh_tokens SET revoked_reason = 'practice' WHERE revoked_reason = 'admin';
ALTER TABLE refresh_tokens ADD CONSTRAINT ck_refresh_tokens_reason
  CHECK (revoked_reason IN ('rotated', 'logout', 'reuse_detected', 'password_change', 'practice', 'access_ended'));

UPDATE users SET is_active = false WHERE role = 'admin';
UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = 'practice'
 WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE role = 'admin');

-- Aucun compte administrateur actif ne peut plus exister.
ALTER TABLE users ADD CONSTRAINT ck_users_no_admin CHECK (role <> 'admin' OR NOT is_active);
