-- =============================================================================
-- 0036 · Encaissement : une note d'honoraires par visite (ou par acte hors rendez-vous), payée en
-- une fois, en plusieurs fois, ou gratuite (montant nul, motif obligatoire).
--  - Le montant payé et l'état (émise, payée en partie, payée) sont tenus par la base à chaque
--    paiement : ils ne peuvent pas diverger des paiements enregistrés.
--  - Un paiement ne se supprime jamais : une erreur de saisie s'annule, avec un motif.
--  - Une note s'annule (motif) seulement si aucun paiement n'y est actif.
--  - Numérotation continue par année : 2030-000001, 2030-000002…
-- =============================================================================

ALTER TABLE invoices
  ADD COLUMN doctor_id   uuid        REFERENCES doctors (id) ON DELETE RESTRICT,
  ADD COLUMN note        text        CONSTRAINT ck_invoices_note CHECK (char_length(note) BETWEEN 1 AND 300),
  ADD COLUMN voided_at   timestamptz,
  ADD COLUMN void_reason text        CONSTRAINT ck_invoices_void_reason CHECK (char_length(void_reason) BETWEEN 3 AND 300),
  ADD COLUMN voided_by   uuid        REFERENCES users (id) ON DELETE SET NULL;

UPDATE invoices i SET doctor_id = a.doctor_id FROM appointments a WHERE a.id = i.appointment_id AND i.doctor_id IS NULL;
ALTER TABLE invoices ALTER COLUMN doctor_id SET NOT NULL;

ALTER TABLE invoices
  ADD CONSTRAINT ck_invoices_void CHECK ((status = 'void') = (voided_at IS NOT NULL) AND (voided_at IS NULL) = (void_reason IS NULL)),
  ADD CONSTRAINT ck_invoices_void_unpaid CHECK (status <> 'void' OR paid_cents = 0),
  -- Visite gratuite : on dit pourquoi (contrôle, famille, confrère…).
  ADD CONSTRAINT ck_invoices_free_reason CHECK (total_cents > 0 OR status = 'draft' OR note IS NOT NULL);

-- Une visite a au plus UNE note active ; une note annulée laisse refaire la bonne.
ALTER TABLE invoices DROP CONSTRAINT uq_invoices_appointment;
CREATE UNIQUE INDEX ux_invoices_appointment_active ON invoices (appointment_id) WHERE status <> 'void';

CREATE INDEX ix_invoices_doctor_issued ON invoices (doctor_id, issued_at) WHERE status <> 'draft';
CREATE INDEX ix_invoices_outstanding ON invoices (doctor_id, issued_at) WHERE status IN ('issued', 'partially_paid');

-- Le dossier peut changer (fusion de dossiers) ; le reste d'une note émise, jamais. Une note
-- annulée est définitive.
CREATE OR REPLACE FUNCTION guard_issued_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' THEN
    RETURN NEW;
  END IF;
  IF (NEW.number, NEW.total_cents, NEW.currency, NEW.issued_at, NEW.doctor_id, NEW.note, NEW.appointment_id)
     IS DISTINCT FROM (OLD.number, OLD.total_cents, OLD.currency, OLD.issued_at, OLD.doctor_id, OLD.note, OLD.appointment_id) THEN
    RAISE EXCEPTION 'Invoice % is issued and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'void' AND (NEW.status, NEW.paid_cents, NEW.voided_at, NEW.void_reason)
     IS DISTINCT FROM (OLD.status, OLD.paid_cents, OLD.voided_at, OLD.void_reason) THEN
    RAISE EXCEPTION 'Invoice % is void: final', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION guard_invoice_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Invoice % is issued: it is voided, never deleted', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER trg_invoices_no_delete BEFORE DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION guard_invoice_delete();

ALTER TABLE payments
  ADD COLUMN cancelled_at  timestamptz,
  ADD COLUMN cancel_reason text CONSTRAINT ck_payments_cancel_reason CHECK (char_length(cancel_reason) BETWEEN 3 AND 300),
  ADD COLUMN cancelled_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD CONSTRAINT ck_payments_cancelled CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL));
CREATE INDEX ix_payments_day_active ON payments (paid_at) WHERE cancelled_at IS NULL;

-- Chaque paiement (ou son annulation) met à jour le montant payé et l'état de la note.
CREATE FUNCTION apply_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv   invoices%ROWTYPE;
  delta bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment % is never deleted: cancel it', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.cancelled_at IS NOT NULL
       OR NEW.cancelled_at IS NULL
       OR (NEW.invoice_id, NEW.amount_cents, NEW.method, NEW.paid_at, NEW.received_by)
          IS DISTINCT FROM (OLD.invoice_id, OLD.amount_cents, OLD.method, OLD.paid_at, OLD.received_by) THEN
      RAISE EXCEPTION 'Payment % is immutable (it can only be cancelled once)', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    delta := -OLD.amount_cents;
  ELSE
    IF NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'A payment is recorded before being cancelled' USING ERRCODE = 'check_violation';
    END IF;
    delta := NEW.amount_cents;
  END IF;

  SELECT * INTO inv FROM invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF inv.status IN ('draft', 'void') THEN
    RAISE EXCEPTION 'Invoice % does not accept payments (%)', inv.id, inv.status USING ERRCODE = 'check_violation';
  END IF;
  UPDATE invoices
     SET paid_cents = inv.paid_cents + delta,
         status = CASE
           WHEN inv.paid_cents + delta >= inv.total_cents THEN 'paid'::invoice_status
           WHEN inv.paid_cents + delta = 0 THEN 'issued'::invoice_status
           ELSE 'partially_paid'::invoice_status
         END
   WHERE id = inv.id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_payments_apply AFTER INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION apply_payment();
CREATE TRIGGER trg_payments_no_delete BEFORE DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION apply_payment();

ALTER TABLE activity_log DROP CONSTRAINT ck_activity_log_action;
ALTER TABLE activity_log ADD CONSTRAINT ck_activity_log_action CHECK (action IN (
  'patient.created', 'patient.updated', 'medical.updated', 'health.updated',
  'document.added', 'document.updated', 'document.deleted',
  'appointment.booked', 'appointment.cancelled', 'appointment.checked_in', 'appointment.started',
  'appointment.completed', 'appointment.no_show', 'appointment.confirmed', 'appointment.walk_in',
  'care.created', 'care.updated',
  'invitation.created', 'app_access.revoked', 'app_access.blocked', 'app_access.unblocked',
  'consultation.created', 'consultation.updated',
  'medical_document.issued', 'medical_document.cancelled',
  'invoice.issued', 'invoice.voided', 'payment.received', 'payment.cancelled'));
