-- Recherche au guichet : « prénom nom » autant que « nom prénom », et par numéro de téléphone.
-- Index trigrammes : la recherche « contient » reste indexée.
CREATE INDEX ix_patients_search_first_last_trgm ON patients
  USING gin ((lower(first_name || ' ' || last_name)) gin_trgm_ops) WHERE deleted_at IS NULL;

CREATE INDEX ix_patients_phone_trgm ON patients
  USING gin (phone gin_trgm_ops) WHERE deleted_at IS NULL;
