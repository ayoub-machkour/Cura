-- =============================================================================
-- 0040 · Vérifier l'authenticité d'un document médical imprimé.
-- Chaque document reçoit un code aléatoire de 16 caractères (80 bits, alphabet de Crockford sans
-- I, L, O, U pour être recopié sans erreur) imprimé avec un QR code. Une page publique dit, pour ce
-- code seulement : authentique ou annulé, type, date, médecin, initiales du patient. Jamais le contenu.
-- Le code est fixé à la création et ne change jamais (garde du document).
-- =============================================================================

CREATE FUNCTION new_verification_code() RETURNS text LANGUAGE sql VOLATILE AS $$
  -- Octets pris dans deux UUID v4 en évitant ceux qui portent la version et la variante (6, 8, 22, 24).
  SELECT string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', get_byte(r.b, i) % 32 + 1, 1), '' ORDER BY i)
    FROM (SELECT uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) AS b) r,
         unnest(ARRAY[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17]) AS i
$$;

-- Défaut volatil : chaque document existant reçoit son propre code.
ALTER TABLE medical_documents
  ADD COLUMN verification_code text NOT NULL DEFAULT new_verification_code()
    CONSTRAINT ck_medical_documents_verification CHECK (verification_code ~ '^[0-9A-HJKMNP-TV-Z]{16}$');
ALTER TABLE medical_documents ADD CONSTRAINT uq_medical_documents_verification UNIQUE (verification_code);

CREATE OR REPLACE FUNCTION guard_medical_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'medical_documents are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.cancelled_at IS NOT NULL
        AND (NEW.cancelled_at, NEW.cancelled_reason, NEW.cancelled_by) IS DISTINCT FROM (OLD.cancelled_at, OLD.cancelled_reason, OLD.cancelled_by))
     OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
     OR NEW.consultation_id IS DISTINCT FROM OLD.consultation_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.issued_on IS DISTINCT FROM OLD.issued_on
     OR NEW.content IS DISTINCT FROM OLD.content
     OR NEW.shared_with_patient IS DISTINCT FROM OLD.shared_with_patient
     OR NEW.author_user_id IS DISTINCT FROM OLD.author_user_id
     OR NEW.as_replacement IS DISTINCT FROM OLD.as_replacement
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.verification_code IS DISTINCT FROM OLD.verification_code THEN
    RAISE EXCEPTION 'medical document % is issued and immutable (cancel it instead)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
