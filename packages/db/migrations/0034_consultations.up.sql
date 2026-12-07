-- =============================================================================
-- 0034 : compte rendu de CONSULTATION, le suivi du dossier dans le temps
-- Chaque visite garde sa trace : motif, examen, diagnostic, conduite à tenir, et un résumé écrit
-- POUR le patient (le seul texte qu'il voit dans son application). Les documents du dossier
-- peuvent être rattachés à une consultation (ordonnance, bilan demandé ce jour-là…).
--
-- Une consultation suit le plus souvent un rendez-vous (un compte rendu par rendez-vous), mais
-- peut aussi être notée sans rendez-vous (avis donné au cabinet). Rien ne se supprime : une
-- erreur se corrige par l'auteur, et chaque modification est tracée (rubriques, auteur, date ;
-- jamais les valeurs) dans patient_medical_profile_changes, comme le reste du dossier.
-- =============================================================================

CREATE TABLE consultations (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id       uuid        NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
  -- Agenda de la consultation (celui du titulaire quand un remplaçant consulte).
  doctor_id        uuid        NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
  appointment_id   uuid        REFERENCES appointments (id) ON DELETE RESTRICT,
  occurred_at      timestamptz NOT NULL,
  reason           safe_text   CONSTRAINT ck_consultations_reason CHECK (char_length(reason) BETWEEN 1 AND 300),
  examination      safe_text   CONSTRAINT ck_consultations_examination CHECK (char_length(examination) BETWEEN 1 AND 4000),
  diagnosis        safe_text   CONSTRAINT ck_consultations_diagnosis CHECK (char_length(diagnosis) BETWEEN 1 AND 1000),
  plan             safe_text   CONSTRAINT ck_consultations_plan CHECK (char_length(plan) BETWEEN 1 AND 4000),
  patient_summary  safe_text   CONSTRAINT ck_consultations_summary CHECK (char_length(patient_summary) BETWEEN 1 AND 2000),
  -- Le médecin qui a écrit (seul à pouvoir corriger), et s'il remplaçait le titulaire.
  author_user_id   uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  as_replacement   boolean     NOT NULL DEFAULT false,
  version          integer     NOT NULL DEFAULT 1 CONSTRAINT ck_consultations_version CHECK (version >= 1),
  created_at       timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
  updated_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_consultations_appointment UNIQUE (appointment_id),
  -- Jamais de compte rendu vide.
  CONSTRAINT ck_consultations_not_empty CHECK (COALESCE(reason, examination, diagnosis, plan, patient_summary) IS NOT NULL)
);
CREATE INDEX ix_consultations_patient ON consultations (patient_id, occurred_at DESC, id DESC);
CREATE TRIGGER trg_consultations_updated_at BEFORE UPDATE ON consultations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Document rattaché à la consultation où il a été ajouté (même dossier : vérifié par l'API).
ALTER TABLE patient_documents ADD COLUMN consultation_id uuid REFERENCES consultations (id) ON DELETE RESTRICT;
CREATE INDEX ix_patient_documents_consultation ON patient_documents (consultation_id) WHERE consultation_id IS NOT NULL;

ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked',
  'consultation.created', 'consultation.updated'));
