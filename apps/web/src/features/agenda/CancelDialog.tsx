import { type AgendaEntryDto, CancelAppointmentRequest, type DoctorDto } from '@cura/shared';
import { Form, TextareaField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useCancelAppointment } from '@/features/appointments/api';
import { formatDayLong, formatTime } from '@cura/shared';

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
  return (
    <Dialog
      open={appointment !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Annuler le rendez-vous"
      size="sm"
      description={
        appointment
          ? `${appointment.patientFirstName} ${appointment.patientLastName} — ${formatDayLong(appointment.startsAt, doctor.timezone)} à ${formatTime(appointment.startsAt, doctor.timezone)}`
          : undefined
      }
    >
      {appointment && <CancelForm doctorId={doctor.id} appointmentId={appointment.id} onDone={onClose} />}
    </Dialog>
  );
}

function CancelForm({ doctorId, appointmentId, onDone }: { doctorId: string; appointmentId: string; onDone: () => void }) {
  const cancel = useCancelAppointment(doctorId);
  const form = useZodForm(CancelAppointmentRequest, { defaultValues: { reason: '' } });
  return (
    <Form
      form={form}
      onSubmit={async ({ reason }) => {
        await cancel.mutateAsync({ id: appointmentId, reason });
        onDone();
      }}
    >
      <TextareaField name="reason" label="Motif" hint="Facultatif, ex. « Empêchement, rappellera »" rows={2} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Retour
        </Button>
        <Button type="submit" variant="danger" loading={form.formState.isSubmitting}>
          Annuler le rendez-vous
        </Button>
      </div>
    </Form>
  );
}
