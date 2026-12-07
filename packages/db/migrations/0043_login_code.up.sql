-- =============================================================================
-- 0043, Double vérification à la connexion du personnel : après le mot de passe, un code à
-- 6 chiffres envoyé par email (10 minutes, 5 essais). Un ordinateur peut être marqué « de
-- confiance » 30 jours : le code n'y est plus demandé. Codes et jetons stockés HACHÉS.
-- =============================================================================

CREATE TABLE login_challenges (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash     char(64)    NOT NULL CONSTRAINT ck_login_challenges_hash CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at    timestamptz NOT NULL,
  attempts      integer     NOT NULL DEFAULT 0 CONSTRAINT ck_login_challenges_attempts CHECK (attempts BETWEEN 0 AND 5),
  sent_count    integer     NOT NULL DEFAULT 1 CONSTRAINT ck_login_challenges_sent CHECK (sent_count BETWEEN 1 AND 5),
  last_sent_at  timestamptz NOT NULL DEFAULT now(),
  consumed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ck_login_challenges_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ix_login_challenges_user ON login_challenges (user_id, created_at DESC);

CREATE TABLE trusted_devices (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash    char(64)    NOT NULL CONSTRAINT ck_trusted_devices_hash CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_agent    text        CONSTRAINT ck_trusted_devices_ua CHECK (char_length(user_agent) <= 512),
  expires_at    timestamptz NOT NULL,
  last_used_at  timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),

  -- Un même poste peut être de confiance pour plusieurs comptes (médecin et secrétariat).
  CONSTRAINT uq_trusted_devices_user_token UNIQUE (user_id, token_hash),
  CONSTRAINT ck_trusted_devices_expiry CHECK (expires_at > created_at)
);
