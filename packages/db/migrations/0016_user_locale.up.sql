-- =============================================================================
-- 0016 : langue du compte (français ou darija en lettres arabes)
-- Miroir de LOCALES (packages/shared/src/i18n/locale.ts).
--
-- Choisie dans l'application patient (accueil ou Profil) et envoyée à l'API : les rappels
-- (email et push), écrits par le serveur, partent dans la langue de chaque destinataire.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN locale text NOT NULL DEFAULT 'fr' CONSTRAINT ck_users_locale CHECK (locale IN ('fr', 'ar'));
