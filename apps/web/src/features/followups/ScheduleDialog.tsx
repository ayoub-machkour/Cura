import { addDays, BookAppointmentRequest, type DoctorDto, formatDayLong, formatTime, localDate, type SlotDto } from '@cura/shared';
import { useEffect, useState } from 'react';
import { Form, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { byDay, dayBounds, slotConflict, useBookAppointment, useFreeSlots } from '@/features/agenda/api';
import { useAppointmentTypes } from '@/features/appointments/api';
import { cn } from '@/lib/cn';

/** Délais usuels d'un contrôle : un clic suffit, la date reste ajustable. */
export const FOLLOW_UP_DELAYS = [
  { label: '1 semaine', days: 7 },
  { label: '2 semaines', days: 14 },
  { label: '1 mois', days: 30 },
  { label: '3 mois', days: 91 },
  { label: '6 mois', days: 182 },
] as const;
/** Rendez-vous demandé par téléphone ou au guichet : au plus tôt, ou un peu plus tard. */
export const BOOKING_DELAYS = [
  { label: 'Au plus tôt', days: 0 },
  { label: 'Dans 1 semaine', days: 7 },
  { label: 'Dans 2 semaines', days: 14 },
  { label: 'Dans 1 mois', days: 30 },
] as const;
/** Créneaux proposés : les deux semaines qui suivent la date visée. */
const WINDOW_DAYS = 14;

export interface ScheduleTarget {
  patientId: string;
  patientName: string;
  /** Visite qui motive un contrôle (en cours ou terminée) ; absent pour un rendez-vous ordinaire. */
  followUpOf?: { appointmentId: string; appointmentTypeId: string };
}

/**
 * Rendez-vous pris PAR LE CABINET pour un patient connu :
 *  - ordinaire (patient au téléphone ou au guichet) : au plus tôt ou à une date voulue ;
 *  - contrôle (2e, 3e consultation…) : rattaché à la visite d'origine, le patient n'a rien à choisir.
 * Dans les deux cas le rendez-vous apparaît dans l'application du patient, qui est prévenu.
 */
export function ScheduleDialog({
  doctor,
  target: origin,
  onClose,
}: {
  doctor: DoctorDto;
  target: ScheduleTarget | null;
  onClose: () => void;
}) {
  const [done, setDone] = useState<SlotDto | null>(null);
  const close = () => {
    setDone(null);
    onClose();
  };
  return (
    <Dialog
      open={origin !== null}
      onOpenChange={(open) => !open && close()}
      title={origin?.followUpOf ? 'Planifier un contrôle' : 'Nouveau rendez-vous'}
      description={origin ? `Pour ${origin.patientName}` : undefined}
      size="lg"
    >
      {origin &&
        (done ? (
          <div className="space-y-4">
            <Alert tone="success" title={origin.followUpOf ? 'Contrôle planifié' : 'Rendez-vous réservé'}>
              {formatDayLong(done.startsAt, doctor.timezone)} à {formatTime(done.startsAt, doctor.timezone)}. {origin.patientName} le voit
              dans son application et peut le confirmer.
            </Alert>
            <div className="flex justify-end">
              <Button onClick={close}>Fermer</Button>
            </div>
          </div>
        ) : (
          <ScheduleForm doctor={doctor} origin={origin} onBooked={setDone} />
        ))}
    </Dialog>
  );
}

function ScheduleForm({ doctor, origin, onBooked }: { doctor: DoctorDto; origin: ScheduleTarget; onBooked: (slot: SlotDto) => void }) {
  const tz = doctor.timezone;
  const today = localDate(new Date(), tz);
  const followUp = origin.followUpOf;
  const delays = followUp ? FOLLOW_UP_DELAYS : BOOKING_DELAYS;
  const initialDelay = followUp ? FOLLOW_UP_DELAYS[2].days : 0;
  const [delay, setDelay] = useState<number | null>(initialDelay);
  const [fromDate, setFromDate] = useState(addDays(today, initialDelay));
  const [slot, setSlot] = useState<SlotDto | null>(null);
  const [taken, setTaken] = useState(false);
  const slots = useFreeSlots(doctor, fromDate, WINDOW_DAYS);
  const book = useBookAppointment(doctor.id);
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const form = useZodForm(BookAppointmentRequest, {
    defaultValues: {
      slotId: '',
      patientId: origin.patientId,
      followUpOfId: followUp?.appointmentId,
      appointmentTypeId: followUp && types.some((t) => t.id === followUp.appointmentTypeId && t.isActive) ? followUp.appointmentTypeId : '',
      idempotencyKey: crypto.randomUUID(),
      note: '',
    },
  });

  // Contrôle : même soin que la visite d'origine par défaut, dès que la liste des soins est chargée.
  const originType = followUp?.appointmentTypeId;
  useEffect(() => {
    if (originType && !form.getValues('appointmentTypeId') && types.some((t) => t.id === originType && t.isActive)) {
      form.setValue('appointmentTypeId', originType);
    }
  }, [types, originType, form]);

  const goTo = (date: string, days: number | null) => {
    setDelay(days);
    setFromDate(date < today ? today : date);
    setSlot(null);
    form.setValue('slotId', '');
  };
  const choose = (s: SlotDto) => {
    setSlot(s);
    setTaken(false);
    form.setValue('slotId', s.id, { shouldValidate: true });
    // Autre créneau = autre réservation : nouvelle clé.
    form.setValue('idempotencyKey', crypto.randomUUID());
  };

  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        try {
          await book.mutateAsync(values);
          onBooked(slot!);
        } catch (err) {
          if (!slotConflict(err)) throw err;
          // Pris entre-temps : la liste se recharge, on en choisit un autre.
          setTaken(true);
          setSlot(null);
          form.setValue('slotId', '');
          void slots.refetch();
        }
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{followUp ? 'Dans' : 'Quand ?'}</legend>
        <div className="flex flex-wrap items-center gap-2">
          {delays.map((d) => (
            <Button
              key={d.days}
              size="sm"
              variant={delay === d.days ? 'primary' : 'secondary'}
              aria-pressed={delay === d.days}
              onClick={() => goTo(addDays(today, d.days), d.days)}
            >
              {d.label}
            </Button>
          ))}
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            ou à partir du
            <Input
              type="date"
              className="h-8 w-40"
              value={fromDate}
              min={today}
              onChange={(e) => e.target.value && goTo(e.target.value, null)}
            />
          </label>
        </div>
      </fieldset>

      {taken && <Alert tone="warning">Ce créneau vient d’être pris. Choisissez-en un autre.</Alert>}

      <section aria-label="Créneaux libres" className="max-h-72 space-y-3 overflow-y-auto rounded-md border border-border p-3">
        {slots.isPending ? (
          <Spinner />
        ) : slots.isError ? (
          <Alert tone="danger">Créneaux indisponibles pour le moment.</Alert>
        ) : slots.data.length === 0 ? (
          <p className="text-ink-muted">
            Aucun créneau libre du {formatDayLong(dayBounds(fromDate, tz).from, tz)} au{' '}
            {formatDayLong(dayBounds(addDays(fromDate, WINDOW_DAYS - 1), tz).from, tz)}. Essayez une autre date.
          </p>
        ) : (
          [...byDay(slots.data, tz)].map(([day, list]) => (
            <div key={day}>
              <p className="mb-1.5 text-sm font-medium capitalize">{formatDayLong(list[0]!.startsAt, tz)}</p>
              <div className="flex flex-wrap gap-1.5">
                {list.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={slot?.id === s.id}
                    aria-label={`${formatDayLong(s.startsAt, tz)} à ${formatTime(s.startsAt, tz)}`}
                    onClick={() => choose(s)}
                    className={cn(
                      'h-8 cursor-pointer rounded-md border px-2.5 text-sm tabular-nums',
                      slot?.id === s.id
                        ? 'border-primary bg-primary text-primary-ink'
                        : 'border-border-strong bg-surface hover:bg-surface-muted',
                    )}
                  >
                    {formatTime(s.startsAt, tz)}
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </section>
      {form.formState.errors.slotId && <p className="text-sm text-danger">Choisissez un créneau.</p>}

      <SelectField
        name="appointmentTypeId"
        label="Soin"
        options={types.filter((t) => t.isActive).map((t) => ({ value: t.id, label: `${t.label} (${t.durationMinutes} min)` }))}
        placeholder="Choisir…"
        required
      />
      <TextareaField name="note" label="Note" hint="Facultatif, 500 caractères maximum" rows={2} />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>
          {followUp ? 'Planifier le contrôle' : 'Réserver'}
        </Button>
      </div>
    </Form>
  );
}
