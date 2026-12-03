import { type AppointmentDto, CreateWalkInRequest, type DoctorDto, type PatientDto } from '@cura/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Form, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useAppointmentTypes } from '@/features/appointments/api';
import { doctorName } from '@/features/doctors/doctor-context';
import { PatientIdentity, PatientPicker } from '@/features/patients/PatientPicker';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';

/** Patient venu sans rendez-vous : 1) qui ? 2) pour quel soin ? → directement en salle d'attente. */
export function WalkInDialog({ doctor, open, onOpenChange }: { doctor: DoctorDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Patient sans rendez-vous"
      description={`Entrée directe en salle d’attente · ${doctorName(doctor)}`}
    >
      <WalkInFlow doctor={doctor} onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

function WalkInFlow({ doctor, onDone }: { doctor: DoctorDto; onDone: () => void }) {
  const [patient, setPatient] = useState<PatientDto | null>(null);
  if (!patient) return <PatientPicker onSelect={setPatient} />;
  return <WalkInForm doctor={doctor} patient={patient} onChangePatient={() => setPatient(null)} onDone={onDone} />;
}

function WalkInForm({
  doctor,
  patient,
  onChangePatient,
  onDone,
}: {
  doctor: DoctorDto;
  patient: PatientDto;
  onChangePatient: () => void;
  onDone: () => void;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const options = types.filter((t) => t.isActive).map((t) => ({ value: t.id, label: `${t.label} (${t.durationMinutes} min)` }));
  const form = useZodForm(CreateWalkInRequest, {
    defaultValues: { patientId: patient.id, doctorId: doctor.id, appointmentTypeId: '', note: '' },
  });
  const register = useMutation({
    mutationFn: (body: CreateWalkInRequest) => api.post<AppointmentDto>('/walk-ins', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) }),
  });

  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await register.mutateAsync(values);
        onDone();
      }}
    >
      <div className="flex items-center justify-between gap-3 rounded-md bg-surface-muted px-3 py-2">
        <PatientIdentity patient={patient} />
        <Button variant="ghost" size="sm" onClick={onChangePatient}>
          Changer
        </Button>
      </div>
      <SelectField name="appointmentTypeId" label="Soin" options={options} placeholder="Choisir…" required />
      <TextareaField name="note" label="Note pour le médecin" hint="Facultatif, 500 caractères maximum" rows={2} />
      <div className="flex justify-end gap-2">
        <Button type="submit" loading={form.formState.isSubmitting}>
          Ajouter à la salle d’attente
        </Button>
      </div>
    </Form>
  );
}
