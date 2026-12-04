ALTER TABLE appointment_types DROP CONSTRAINT ck_appointment_types_label;
ALTER TABLE appointment_types ADD CONSTRAINT ck_appointment_types_label CHECK (
  label = btrim(label) AND char_length(label) BETWEEN 1 AND 120
);
