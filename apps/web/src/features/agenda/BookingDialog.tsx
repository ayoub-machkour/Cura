import { BookAppointmentRequest, type DoctorDto, type PatientDto, type SlotDto } from '@cura/shared';
import { useState } from 'react';
import { Form, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useAppointmentTypes } from '@/features/appointments/api';
import { doctorName } from '@/features/doctors/doctor-context';
import { PatientIdentity, PatientPicker } from '@/features/patients/PatientPicker';
import { formatDayLong, formatTime } from '@cura/shared';
import { slotConflict, useBookAppointment } from './api';

/**
 * Réservation au guichet ou par téléphone : 1) le patient, 2) le soin.
 * La clé d'idempotence est générée UNE fois par réservation : un double clic ou un nouvel essai
 * après une coupure réseau ne crée jamais deux rendez-vous.
 */
export function BookingDialog({ doctor, slot, onClose }: { doctor: DoctorDto; slot: SlotDto | null; onClose: () => void }) {
  return (
    <Dialog
      open={slot !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Nouveau rendez-vous"
      description={
        slot
          ? `${doctorName(doctor)} · ${formatDayLong(slot.startsAt, doctor.timezone)} à ${formatTime(slot.startsAt, doctor.timezone)}`
          : undefined
      }
    >
      {slot && <BookingFlow doctor={doctor} initialSlot={slot} onDone={onClose} />}
    </Dialog>
  );
}

function BookingFlow({ doctor, initialSlot, onDone }: { doctor: DoctorDto; initialSlot: SlotDto; onDone: () => void }) {
  const [patient, setPatient] = useState<PatientDto | null>(null);
  if (!patient) return <PatientPicker onSelect={setPatient} />;
  return (
    <BookingForm doctor={doctor} initialSlot={initialSlot} patient={patient} onChangePatient={() => setPatient(null)} onDone={onDone} />
  );
}

function BookingForm({
  doctor,
  initialSlot,
  patient,
  onChangePatient,
  onDone,
}: {
  doctor: DoctorDto;
  initialSlot: SlotDto;
  patient: PatientDto;
  onChangePatient: () => void;
  onDone: () => void;
}) {
  const book = useBookAppointment(doctor.id);
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const [slot, setSlot] = useState(initialSlot);
  const [alternatives, setAlternatives] = useState<SlotDto[] | null>(null);
  const slotMinutes = (new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime()) / 60_000;
  const options = types
    .filter((t) => t.isActive)
    .map((t) => ({
      value: t.id,
      label: `${t.label} (${t.durationMinutes} min)${t.durationMinutes > slotMinutes ? ' (trop long pour ce créneau)' : ''}`,
      disabled: t.durationMinutes > slotMinutes,
    }));
  const form = useZodForm(BookAppointmentRequest, {
    defaultValues: { slotId: slot.id, patientId: patient.id, appointmentTypeId: '', idempotencyKey: crypto.randomUUID(), note: '' },
  });
  const tz = doctor.timezone;

  const chooseAlternative = (alt: SlotDto) => {
    setSlot(alt);
    setAlternatives(null);
    form.setValue('slotId', alt.id);
    // Autre créneau = autre réservation : nouvelle clé.
    form.setValue('idempotencyKey', crypto.randomUUID());
    form.clearErrors();
  };

  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        try {
          await book.mutateAsync(values);
          onDone();
        } catch (err) {
          const conflict = slotConflict(err);
          if (!conflict) throw err;
          setAlternatives(conflict.alternatives);
        }
      }}
    >
      <div className="flex items-center justify-between gap-3 rounded-md bg-surface-muted px-3 py-2">
        <PatientIdentity patient={patient} />
        <Button variant="ghost" size="sm" onClick={onChangePatient}>
          Changer
        </Button>
      </div>

      {alternatives && (
        <Alert tone="warning" title="Ce créneau vient d’être pris">
          {alternatives.length === 0 ? (
            <p>Aucun autre créneau proche n’est disponible. Choisissez un autre jour dans l’agenda.</p>
          ) : (
            <>
              <p>Créneaux disponibles les plus proches :</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {alternatives.map((alt) => (
                  <Button key={alt.id} size="sm" variant="secondary" onClick={() => chooseAlternative(alt)}>
                    {formatDayLong(alt.startsAt, tz).replace(/ \d{4}$/, '')} à {formatTime(alt.startsAt, tz)}
                  </Button>
                ))}
              </div>
            </>
          )}
        </Alert>
      )}

      {slot.id !== initialSlot.id && (
        <p className="text-ink-muted">
          Nouveau créneau :{' '}
          <strong className="text-ink">
            {formatDayLong(slot.startsAt, tz)} à {formatTime(slot.startsAt, tz)}
          </strong>
        </p>
      )}

      <SelectField name="appointmentTypeId" label="Soin" options={options} placeholder="Choisir…" required />
      <TextareaField name="note" label="Note" hint="Facultatif, 500 caractères maximum" rows={2} />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting} disabled={alternatives !== null}>
          Réserver
        </Button>
      </div>
    </Form>
  );
}
