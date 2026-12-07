-- =============================================================================
-- 0035 : documents médicaux rédigés dans Cura (ordonnance, arrêt de travail, certificat, lettre
-- d'orientation) et PAPIER À EN-TÊTE du médecin (logo, cachet, signature, lignes de titres).
--
-- Un document est enregistré STRUCTURÉ (médicaments, posologie, dates…), pas en fichier : il
-- s'imprime depuis le navigateur du cabinet avec l'en-tête, le cachet et la signature, et le
-- patient le retrouve dans son application (copie numérique, sans cachet ni signature : elle ne
-- peut pas être réimprimée comme un original).
--
-- Un document délivré ne se modifie jamais : une erreur se corrige en l'ANNULANT (motif, auteur,
-- date) puis en en rédigeant un nouveau. Rien ne se supprime.
-- =============================================================================

CREATE TABLE doctor_letterheads (
  doctor_id       uuid        PRIMARY KEY REFERENCES doctors (id) ON DELETE CASCADE,
  -- Sous le nom : diplômes, fonctions (« Lauréat de la Faculté de médecine de Rabat »…), une par ligne.
  title_lines     safe_text   CONSTRAINT ck_letterheads_title_lines CHECK (char_length(title_lines) BETWEEN 1 AND 400),
  -- Bloc en arabe, à droite de l'en-tête (usage marocain), une ligne par ligne.
  arabic_lines    safe_text   CONSTRAINT ck_letterheads_arabic_lines CHECK (char_length(arabic_lines) BETWEEN 1 AND 400),
  -- Identifiant national des professionnels de santé (imprimé sous le nom).
  inpe            text        CONSTRAINT ck_letterheads_inpe CHECK (inpe ~ '^[0-9]{6,12}$'),
  -- Pied de page : horaires, « sur rendez-vous », numéro d'urgence…
  footer          safe_text   CONSTRAINT ck_letterheads_footer CHECK (char_length(footer) BETWEEN 1 AND 300),
  paper_size      text        NOT NULL DEFAULT 'A5' CONSTRAINT ck_letterheads_paper CHECK (paper_size IN ('A5', 'A4')),
  -- Images (PNG ou JPEG, métadonnées retirées, 512 Ko au plus chacune).
  logo            bytea       CONSTRAINT ck_letterheads_logo CHECK (octet_length(logo) BETWEEN 1 AND 524288),
  logo_mime       text        CONSTRAINT ck_letterheads_logo_mime CHECK (logo_mime IN ('image/png', 'image/jpeg')),
  stamp           bytea       CONSTRAINT ck_letterheads_stamp CHECK (octet_length(stamp) BETWEEN 1 AND 524288),
  stamp_mime      text        CONSTRAINT ck_letterheads_stamp_mime CHECK (stamp_mime IN ('image/png', 'image/jpeg')),
  signature       bytea       CONSTRAINT ck_letterheads_signature CHECK (octet_length(signature) BETWEEN 1 AND 524288),
  signature_mime  text        CONSTRAINT ck_letterheads_signature_mime CHECK (signature_mime IN ('image/png', 'image/jpeg')),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ck_letterheads_logo_pair CHECK ((logo IS NULL) = (logo_mime IS NULL)),
  CONSTRAINT ck_letterheads_stamp_pair CHECK ((stamp IS NULL) = (stamp_mime IS NULL)),
  CONSTRAINT ck_letterheads_signature_pair CHECK ((signature IS NULL) = (signature_mime IS NULL))
);
CREATE TRIGGER trg_doctor_letterheads_updated_at BEFORE UPDATE ON doctor_letterheads
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE medical_documents (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id          uuid        NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  -- Agenda (et donc en-tête) du document : celui du titulaire quand un remplaçant le rédige.
  doctor_id           uuid        NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  consultation_id     uuid        REFERENCES consultations (id) ON DELETE RESTRICT,
  kind                text        NOT NULL CONSTRAINT ck_medical_documents_kind CHECK (
                        kind IN ('prescription', 'sick_leave', 'certificate', 'referral')),
  issued_on           date        NOT NULL CONSTRAINT ck_medical_documents_issued CHECK (issued_on >= DATE '2000-01-01'),
  -- Contenu propre au type, validé par l'API (schémas partagés) ; borné ici.
  content             jsonb       NOT NULL CONSTRAINT ck_medical_documents_content CHECK (
                        jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 32768),
  -- Envoyé dans l'application du patient (copie numérique).
  shared_with_patient boolean     NOT NULL DEFAULT true,
  author_user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  as_replacement      boolean     NOT NULL DEFAULT false,
  cancelled_at        timestamptz,
  cancelled_reason    safe_text   CONSTRAINT ck_medical_documents_cancel_reason CHECK (char_length(cancelled_reason) BETWEEN 3 AND 300),
  cancelled_by        uuid        REFERENCES users (id) ON DELETE RESTRICT,
  created_at          timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),

  CONSTRAINT ck_medical_documents_cancel CHECK (
    (cancelled_at IS NULL AND cancelled_reason IS NULL AND cancelled_by IS NULL)
    OR (cancelled_at IS NOT NULL AND cancelled_reason IS NOT NULL AND cancelled_by IS NOT NULL))
);
CREATE INDEX ix_medical_documents_patient ON medical_documents (patient_id, created_at DESC, id DESC);
CREATE INDEX ix_medical_documents_consultation ON medical_documents (consultation_id) WHERE consultation_id IS NOT NULL;

-- Un document délivré est IMMUABLE : seule l'annulation (une fois) est permise, et le changement
-- de dossier lors d'une fusion de dossiers en double.
CREATE FUNCTION guard_medical_document() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER trg_medical_documents_immutable BEFORE UPDATE OR DELETE ON medical_documents
  FOR EACH ROW EXECUTE FUNCTION guard_medical_document();

ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked',
  'consultation.created', 'consultation.updated',
  'medical_document.issued', 'medical_document.cancelled'));
