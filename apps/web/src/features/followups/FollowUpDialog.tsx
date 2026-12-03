import { addDays, BookAppointmentRequest, type DoctorDto, formatDayLong, formatTime, localDate, type SlotDto } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Form, SelectField, TextareaField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { dayBounds, slotConflict, useBookAppointment } from '@/features/agenda/api';
import { useAppointmentTypes } from '@/features/appointments/api';
import { fetchAllPages } from '@/lib/api/paginate';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { keys } from '@/lib/query-keys';

/** Délais usuels d'un contrôle : un clic suffit, la date reste ajustable. */
export const DELAYS = [
  { label: '1 semaine', days: 7 },
  { label: '2 semaines', days: 14 },
  { label: '1 mois', days: 30 },
  { label: '3 mois', days: 91 },
  { label: '6 mois', days: 182 },
] as const;
/** Créneaux proposés : la semaine qui commence à la date visée. */
const WINDOW_DAYS = 7;

export interface FollowUpOrigin {
  /** Visite qui motive le contrôle (en cours ou terminée). */
  appointmentId: string;
  appointmentTypeId: string;
  patientId: string;
  patientName: string;
}

/**
 * Contrôle fixé par le cabinet (2e, 3e consultation…) : le patient n'a rien à choisir. Le rendez-vous
 * apparaît dans son application, rattaché à la visite d'origine, et il n'a plus qu'à le confirmer.
 */
export function FollowUpDialog({ doctor, origin, onClose }: { doctor: DoctorDto; origin: FollowUpOrigin | null; onClose: () => void }) {
  const [done, setDone] = useState<SlotDto | null>(null);
  const close = () => {
    setDone(null);
    onClose();
  };
  return (
    <Dialog
      open={origin !== null}
      onOpenChange={(open) => !open && close()}
      title="Planifier un contrôle"
      description={origin ? `Pour ${origin.patientName}` : undefined}
      size="lg"
    >
      {origin &&
        (done ? (
          <div className="space-y-4">
            <Alert tone="success" title="Contrôle planifié">
              {formatDayLong(done.startsAt, doctor.timezone)} à {formatTime(done.startsAt, doctor.timezone)}. {origin.patientName} le voit
              dans son application et peut le confirmer.
            </Alert>
            <div className="flex justify-end">
              <Button onClick={close}>Fermer</Button>
            </div>
          </div>
        ) : (
          <FollowUpForm doctor={doctor} origin={origin} onBooked={setDone} />
        ))}
    </Dialog>
  );
}

function useFreeSlots(doctor: DoctorDto, fromDate: string) {
  const api = useApi();
  const from = dayBounds(fromDate, doctor.timezone).from;
  const to = dayBounds(addDays(fromDate, WINDOW_DAYS - 1), doctor.timezone).to;
  return useQuery({
    queryKey: keys.slots(doctor.id, from, to),
    queryFn: ({ signal }) => fetchAllPages<SlotDto>(api, `/doctors/${doctor.id}/slots`, { from, to }, signal),
  });
}

/** Créneaux regroupés par jour local du cabinet, dans l'ordre. */
export function slotsByDay(slots: readonly SlotDto[], tz: string): [string, SlotDto[]][] {
  const days = new Map<string, SlotDto[]>();
  for (const s of [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const day = localDate(new Date(s.startsAt), tz);
    days.set(day, [...(days.get(day) ?? []), s]);
  }
  return [...days];
}

function FollowUpForm({ doctor, origin, onBooked }: { doctor: DoctorDto; origin: FollowUpOrigin; onBooked: (slot: SlotDto) => void }) {
  const tz = doctor.timezone;
  const today = localDate(new Date(), tz);
  const [delay, setDelay] = useState<number | null>(DELAYS[2].days);
  const [fromDate, setFromDate] = useState(addDays(today, DELAYS[2].days));
  const [slot, setSlot] = useState<SlotDto | null>(null);
  const [taken, setTaken] = useState(false);
  const slots = useFreeSlots(doctor, fromDate);
  const book = useBookAppointment(doctor.id);
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const form = useZodForm(BookAppointmentRequest, {
    defaultValues: {
      slotId: '',
      patientId: origin.patientId,
      followUpOfId: origin.appointmentId,
      appointmentTypeId: types.some((t) => t.id === origin.appointmentTypeId && t.isActive) ? origin.appointmentTypeId : '',
      idempotencyKey: crypto.randomUUID(),
      note: '',
    },
  });

  // Même soin que la visite d'origine par défaut, dès que la liste des soins est chargée.
  useEffect(() => {
    if (!form.getValues('appointmentTypeId') && types.some((t) => t.id === origin.appointmentTypeId && t.isActive)) {
      form.setValue('appointmentTypeId', origin.appointmentTypeId);
    }
  }, [types, origin.appointmentTypeId, form]);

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
        <legend className="mb-2 text-sm font-medium">Dans</legend>
        <div className="flex flex-wrap items-center gap-2">
          {DELAYS.map((d) => (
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
          slotsByDay(slots.data, tz).map(([day, list]) => (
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
          Planifier le contrôle
        </Button>
      </div>
    </Form>
  );
}
