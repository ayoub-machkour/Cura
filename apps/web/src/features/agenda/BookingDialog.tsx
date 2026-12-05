import { BookAppointmentRequest, type DoctorDto, labelsFor, type PatientDto, type SlotDto } from '@cura/shared';
import { useState } from 'react';
import { Form, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useAppointmentTypes } from '@/features/appointments/api';
import { useDoctorProfile } from '@/features/doctor-profile/api';
import { doctorName } from '@/features/doctors/doctor-context';
import { PatientIdentity, PatientPicker } from '@/features/patients/PatientPicker';
import { formatDayLong, formatTime } from '@cura/shared';
import { slotConflict, useBookAppointment } from './api';
import { useLocale, useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { agendaText } from './text';

/**
 * Réservation au guichet ou par téléphone : 1) le patient, 2) le soin.
 * La clé d'idempotence est générée UNE fois par réservation : un double clic ou un nouvel essai
 * après une coupure réseau ne crée jamais deux rendez-vous.
 */
export function BookingDialog({ doctor, slot, onClose }: { doctor: DoctorDto; slot: SlotDto | null; onClose: () => void }) {
  const t = useText(agendaText);
  const tc = useText(commonText);
  return (
    <Dialog
      open={slot !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t.newAppointment}
      description={
        slot
          ? `${doctorName(doctor)} · ${tc.at(formatDayLong(slot.startsAt, doctor.timezone), formatTime(slot.startsAt, doctor.timezone))}`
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
  const t = useText(agendaText);
  const tc = useText(commonText);
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const locale = useLocale();
  // Couverture du patient absente de celles que le médecin a déclarées : on prévient l'accueil.
  const accepted = useDoctorProfile(doctor.id).data?.insurances ?? [];
  const coverage = patient.coverage && patient.coverage !== 'none' ? patient.coverage : null;
  const coverageWarning = coverage && accepted.length > 0 && !accepted.includes(coverage);
  const [slot, setSlot] = useState(initialSlot);
  const [alternatives, setAlternatives] = useState<SlotDto[] | null>(null);
  const slotMinutes = (new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime()) / 60_000;
  const options = types
    .filter((s) => s.isActive)
    .map((s) => ({
      value: s.id,
      label: `${s.label} (${tc.minutes(s.durationMinutes)})${s.durationMinutes > slotMinutes ? t.tooLong : ''}`,
      disabled: s.durationMinutes > slotMinutes,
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
          {tc.change}
        </Button>
      </div>

      {coverageWarning && <Alert tone="info">{t.coverageNotAccepted(labelsFor(locale).coverage[coverage], doctorName(doctor))}</Alert>}

      {alternatives && (
        <Alert tone="warning" title={t.slotTaken}>
          {alternatives.length === 0 ? (
            <p>{t.noAlternative}</p>
          ) : (
            <>
              <p>{t.alternatives}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {alternatives.map((alt) => (
                  <Button key={alt.id} size="sm" variant="secondary" onClick={() => chooseAlternative(alt)}>
                    {tc.at(formatDayLong(alt.startsAt, tz).replace(/ \d{4}$/, ''), formatTime(alt.startsAt, tz))}
                  </Button>
                ))}
              </div>
            </>
          )}
        </Alert>
      )}

      {slot.id !== initialSlot.id && (
        <p className="text-ink-muted">
          {t.newSlot} <strong className="text-ink">{tc.at(formatDayLong(slot.startsAt, tz), formatTime(slot.startsAt, tz))}</strong>
        </p>
      )}

      <SelectField name="appointmentTypeId" label={t.service} options={options} placeholder={tc.choose} required />
      <TextareaField name="note" label={t.note} hint={t.noteHint} rows={2} />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting} disabled={alternatives !== null}>
          {t.book}
        </Button>
      </div>
    </Form>
  );
}
