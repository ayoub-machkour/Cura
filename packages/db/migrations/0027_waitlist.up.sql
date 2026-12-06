-- =============================================================================
-- 0027 : liste d'attente
-- Un patient (depuis l'application) ou le secrétariat inscrit un dossier auprès d'un médecin, pour
-- une plage de jours et un moment de la journée. Quand un créneau se libère (annulation), il est
-- PROPOSÉ au plus ancien inscrit qui correspond : réservé pour lui pendant un court délai, puis
-- proposé au suivant s'il ne l'a pas pris. Le secrétariat reste libre de le donner à quelqu'un d'autre.
-- =============================================================================

CREATE TABLE waitlist_entries (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  uuid        NOT NULL REFERENCES patients (id) ON DELETE CASCADE,
  doctor_id   uuid        NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
  from_date   date        NOT NULL,
  to_date     date        NOT NULL,
  day_period  text        NOT NULL DEFAULT 'any' CONSTRAINT ck_waitlist_period CHECK (day_period IN ('any', 'morning', 'afternoon')),
  -- waiting : en attente ; booked : a pris un rendez-vous ; cancelled : retiré ; expired : plage passée.
  status      text        NOT NULL DEFAULT 'waiting' CONSTRAINT ck_waitlist_status CHECK (status IN ('waiting', 'booked', 'cancelled', 'expired')),
  created_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_waitlist_range CHECK (to_date >= from_date AND to_date - from_date <= 90)
);
-- Une seule inscription active par dossier et par médecin.
CREATE UNIQUE INDEX uq_waitlist_active ON waitlist_entries (patient_id, doctor_id) WHERE status = 'waiting';
-- Ordre d'appel : premier inscrit, premier servi.
CREATE INDEX ix_waitlist_queue ON waitlist_entries (doctor_id, created_at) WHERE status = 'waiting';
CREATE TRIGGER trg_waitlist_updated_at BEFORE UPDATE ON waitlist_entries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Propositions : un créneau libéré, réservé pour un inscrit jusqu'à expires_at.
CREATE TABLE waitlist_offers (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id    uuid        NOT NULL REFERENCES waitlist_entries (id) ON DELETE CASCADE,
  slot_id     uuid        NOT NULL REFERENCES slots (id) ON DELETE CASCADE,
  offered_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  CONSTRAINT ck_waitlist_offer_window CHECK (expires_at > offered_at),
  -- Un même créneau n'est jamais proposé deux fois à la même personne.
  CONSTRAINT uq_waitlist_offer UNIQUE (entry_id, slot_id)
);
CREATE INDEX ix_waitlist_offers_slot ON waitlist_offers (slot_id, expires_at DESC);
CREATE INDEX ix_waitlist_offers_pending ON waitlist_offers (expires_at) WHERE accepted_at IS NULL;

-- Notification au patient : « une place s'est libérée ».
ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind CHECK (kind IN (
  'booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added',
  'booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet',
  'waitlist_offer'));

ALTER TABLE notifications DROP CONSTRAINT ck_notifications_kind_audience;
ALTER TABLE notifications ADD CONSTRAINT ck_notifications_kind_audience CHECK (
  (audience = 'cabinet' AND kind IN ('booked_online', 'cancelled_by_patient', 'confirmed_by_patient', 'document_added_by_patient', 'family_member_added'))
  OR (audience = 'patient' AND kind IN ('booked_by_cabinet', 'follow_up_scheduled', 'cancelled_by_cabinet', 'confirmed_by_cabinet', 'document_added_by_cabinet', 'waitlist_offer'))
);
