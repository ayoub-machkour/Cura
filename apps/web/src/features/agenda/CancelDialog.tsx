import { type AgendaEntryDto, CancelAppointmentRequest, type DoctorDto } from '@cura/shared';
import { Form, TextareaField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useCancelAppointment } from '@/features/appointments/api';
import { formatDayLong, formatTime } from '@cura/shared';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { agendaText } from './text';

/** Annulation avec motif facultatif ; le créneau redevient aussitôt réservable (visible en direct). */
export function CancelDialog({
  doctor,
  appointment,
  onClose,
}: {
  doctor: DoctorDto;
  appointment: AgendaEntryDto | null;
  onClose: () => void;
}) {
  const t = useText(agendaText);
  const tc = useText(commonText);
  return (
    <Dialog
      open={appointment !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t.cancelTitle}
      size="sm"
      description={
        appointment
          ? `${appointment.patientFirstName} ${appointment.patientLastName} · ${tc.at(formatDayLong(appointment.startsAt, doctor.timezone), formatTime(appointment.startsAt, doctor.timezone))}`
          : undefined
      }
    >
      {appointment && <CancelForm doctorId={doctor.id} appointmentId={appointment.id} onDone={onClose} />}
    </Dialog>
  );
}

function CancelForm({ doctorId, appointmentId, onDone }: { doctorId: string; appointmentId: string; onDone: () => void }) {
  const cancel = useCancelAppointment(doctorId);
  const t = useText(agendaText);
  const form = useZodForm(CancelAppointmentRequest, { defaultValues: { reason: '' } });
  return (
    <Form
      form={form}
      onSubmit={async ({ reason }) => {
        await cancel.mutateAsync({ id: appointmentId, reason });
        onDone();
      }}
    >
      <TextareaField name="reason" label={t.reason} hint={t.reasonHint} rows={2} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t.back}
        </Button>
        <Button type="submit" variant="danger" loading={form.formState.isSubmitting}>
          {t.cancelTitle}
        </Button>
      </div>
    </Form>
  );
}
