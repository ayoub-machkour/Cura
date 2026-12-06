-- =============================================================================
-- 0026 : le CABINET et son installation
-- Le nom du cabinet (emails aux patients) n'est plus une variable d'environnement : il est
-- saisi à l'installation (« Installation du cabinet », premier lancement) puis modifiable par
-- le médecin titulaire. Seuls les réglages techniques restent dans l'environnement.
--
-- Installation : un CODE à usage unique est affiché dans les journaux du serveur (accès à la
-- machine = droit d'installer). Seule son empreinte SHA-256 est stockée, effacée une fois le
-- cabinet installé ; un nouveau code est tiré à chaque démarrage tant que ce n'est pas fait.
-- =============================================================================

CREATE TABLE practice (
  -- Une seule ligne : le cabinet de cette installation.
  id               boolean     PRIMARY KEY DEFAULT true CONSTRAINT ck_practice_singleton CHECK (id),
  name             text        CONSTRAINT ck_practice_name CHECK (
                                 name IS NULL OR (name = btrim(name) AND char_length(name) BETWEEN 2 AND 100 AND name !~ '<[a-zA-Z/!?]')
                               ),
  installed_at     timestamptz,
  setup_code_hash  char(64)    CONSTRAINT ck_practice_setup_code CHECK (setup_code_hash ~ '^[0-9a-f]{64}$'),
  updated_at       timestamptz NOT NULL DEFAULT now(),

  -- Installé = nommé, et plus aucun code d'installation valable.
  CONSTRAINT ck_practice_installed CHECK (installed_at IS NULL OR (name IS NOT NULL AND setup_code_hash IS NULL))
);
CREATE TRIGGER trg_practice_updated_at BEFORE UPDATE ON practice
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO practice DEFAULT VALUES;
