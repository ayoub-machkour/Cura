-- =============================================================================
-- 0015 : journal d'activité du cabinet (traçabilité des actions du personnel)
-- Miroir de ACTIVITY_ACTIONS (packages/shared/src/constraints.ts).
--
-- Une ligne par action d'un membre du cabinet : QUI (compte, rôle, remplaçant ou non), QUOI
-- (action), SUR QUEL dossier. Jamais les valeurs saisies (données de santé). Ajout seul :
-- ni modification ni suppression (même trigger que la trace du profil médical).
-- « as_replacement » : action d'un médecin remplaçant sur l'agenda du titulaire, pour que ce
-- que le remplaçant a fait reste distinct de ce qu'a fait le titulaire.
-- =============================================================================

CREATE TABLE activity_log (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  at              timestamptz NOT NULL DEFAULT date_trunc('milliseconds', now()),
  actor_user_id   uuid        REFERENCES users (id) ON DELETE SET NULL,
  actor_role      user_role   NOT NULL CONSTRAINT ck_activity_log_role CHECK (actor_role <> 'patient'),
  as_replacement  boolean     NOT NULL DEFAULT false,
  action          text        NOT NULL CONSTRAINT ck_activity_log_action CHECK (action IN (
                    'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
                    'document.added', 'document.updated', 'document.deleted',
                    'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
                    'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
                    'care.created', 'care.updated')),
  patient_id      uuid        REFERENCES patients (id) ON DELETE RESTRICT,
  subject_id      uuid,
  CONSTRAINT ck_activity_log_replacement CHECK (NOT as_replacement OR actor_role = 'doctor')
);
CREATE INDEX ix_activity_log_actor ON activity_log (actor_user_id, at DESC, id DESC);
CREATE INDEX ix_activity_log_patient ON activity_log (patient_id, at DESC) WHERE patient_id IS NOT NULL;

CREATE TRIGGER trg_activity_log_append_only BEFORE UPDATE OR DELETE ON activity_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Trace du profil médical : distingue aussi le remplaçant.
ALTER TABLE patient_medical_profile_changes ADD COLUMN as_replacement boolean NOT NULL DEFAULT false;
