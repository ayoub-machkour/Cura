ALTER TABLE activity_log DISABLE TRIGGER trg_activity_log_append_only;
DELETE FROM activity_log WHERE action IN ('invoice.issued', 'invoice.voided', 'payment.received', 'payment.cancelled');
ALTER TABLE activity_log ENABLE TRIGGER trg_activity_log_append_only;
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

DROP TRIGGER trg_payments_no_delete ON payments;
DROP TRIGGER trg_payments_apply ON payments;
DROP FUNCTION apply_payment();
DROP INDEX ix_payments_day_active;
ALTER TABLE payments DROP CONSTRAINT ck_payments_cancelled,
  DROP COLUMN cancelled_by, DROP COLUMN cancel_reason, DROP COLUMN cancelled_at;

DROP TRIGGER trg_invoices_no_delete ON invoices;
DROP FUNCTION guard_invoice_delete();

CREATE OR REPLACE FUNCTION guard_issued_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.number      IS DISTINCT FROM OLD.number
    OR NEW.patient_id  IS DISTINCT FROM OLD.patient_id
    OR NEW.total_cents IS DISTINCT FROM OLD.total_cents
    OR NEW.currency    IS DISTINCT FROM OLD.currency
    OR NEW.issued_at   IS DISTINCT FROM OLD.issued_at
  ) THEN
    RAISE EXCEPTION 'Invoice % is issued and immutable', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP INDEX ux_invoices_appointment_active;
ALTER TABLE invoices ADD CONSTRAINT uq_invoices_appointment UNIQUE (appointment_id);
DROP INDEX ix_invoices_outstanding;
DROP INDEX ix_invoices_doctor_issued;
ALTER TABLE invoices DROP CONSTRAINT ck_invoices_free_reason, DROP CONSTRAINT ck_invoices_void_unpaid, DROP CONSTRAINT ck_invoices_void,
  DROP COLUMN voided_by, DROP COLUMN void_reason, DROP COLUMN voided_at, DROP COLUMN note, DROP COLUMN doctor_id;
