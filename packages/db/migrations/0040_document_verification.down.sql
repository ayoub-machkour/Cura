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
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'medical document % is issued and immutable (cancel it instead)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE medical_documents DROP COLUMN verification_code;
DROP FUNCTION new_verification_code();
