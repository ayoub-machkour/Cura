-- =============================================================================
-- 0012 : centre de notifications (historique, lu / non lu par utilisateur)
-- Miroir de NOTIFICATION_KINDS (packages/shared/src/constraints.ts).
-- Une notification est créée dans la MÊME transaction que l'action qui la motive.
-- =============================================================================

CREATE TABLE notifications (
  id                  bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- cabinet : actions des patients ; patient : actions du cabinet sur ses rendez-vous.
  audience            text        NOT NULL CONSTRAINT ck_notifications_audience CHECK (audience IN ('cabinet', 'patient')),
  kind                text        NOT NULL CONSTRAINT ck_notifications_kind CHECK (kind IN (
                        'booked_online', 'cancelled_by_patient', 'confirmed_by_patient',
                        'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet')),
  doctor_id           uuid        NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  patient_id          uuid        NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  appointment_id      uuid        REFERENCES appointments (id) ON DELETE CASCADE,
  appointment_type_id uuid,
  starts_at           timestamptz,
  -- Événement d'origine (outbox) : une seule notification par public et par événement.
  source_event_id     bigint      NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_notifications_event UNIQUE (source_event_id, audience),
  CONSTRAINT ck_notifications_kind_audience CHECK (
    (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient'))
    OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet'))
  )
);
CREATE INDEX ix_notifications_cabinet ON notifications (id DESC) WHERE audience = 'cabinet';
CREATE INDEX ix_notifications_patient ON notifications (patient_id, id DESC) WHERE audience = 'patient';

CREATE TABLE notification_reads (
  user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  notification_id bigint      NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_notification_reads PRIMARY KEY (user_id, notification_id)
);

-- « Tout marquer comme lu » : tout ce qui précède cette borne est lu, sans une ligne par notification.
ALTER TABLE users ADD COLUMN notifications_read_through bigint NOT NULL DEFAULT 0;
