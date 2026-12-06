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
import { markOwnAction } from '@/features/notifications/team';
import { keys } from '@/lib/query-keys';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { queueText } from './text';

/** Patient venu sans rendez-vous : 1) qui ? 2) pour quel soin ? → directement en salle d'attente. */
export function WalkInDialog({
  doctor,
  slot = null,
  open,
  onOpenChange,
}: {
  doctor: DoctorDto;
  /** « 16:30 à 17:00 » : ouvert depuis un créneau libre en cours. */
  slot?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useText(queueText);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t.walkIn} description={t.walkInDescription(doctorName(doctor))}>
      {slot && <p className="rounded-md bg-success-soft px-3 py-2 text-sm font-medium text-success">{t.walkInSlot(slot)}</p>}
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
  const t = useText(queueText);
  const tc = useText(commonText);
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const options = types.filter((s) => s.isActive).map((s) => ({ value: s.id, label: `${s.label} (${tc.minutes(s.durationMinutes)})` }));
  const form = useZodForm(CreateWalkInRequest, {
    defaultValues: { patientId: patient.id, doctorId: doctor.id, appointmentTypeId: '', note: '' },
  });
  const register = useMutation({
    mutationFn: (body: CreateWalkInRequest) => api.post<AppointmentDto>('/walk-ins', body),
    onSuccess: (visit) => {
      markOwnAction(visit.id, 'checked_in');
      return qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) });
    },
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
          {tc.change}
        </Button>
      </div>
      <SelectField name="appointmentTypeId" label={t.service} options={options} placeholder={tc.choose} required />
      <TextareaField name="note" label={t.noteForDoctor} hint={t.noteHint} rows={2} />
      <div className="flex justify-end gap-2">
        <Button type="submit" loading={form.formState.isSubmitting}>
          {t.addToWaiting}
        </Button>
      </div>
    </Form>
  );
}
