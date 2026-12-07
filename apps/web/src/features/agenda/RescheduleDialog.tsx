import { addDays, type AgendaEntryDto, type DoctorDto, formatDayLong, formatTime, localDate, type SlotDto } from '@cura/shared';
import { useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { errorMessage, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { scheduleText } from '@/features/followups/text';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { cn } from '@/lib/cn';
import { byDay, dayBounds, slotConflict, useFreeSlots, useRescheduleAppointment } from './api';
import { agendaText } from './text';

/** Créneaux proposés : les deux semaines qui suivent la date choisie. */
const WINDOW_DAYS = 14;

/**
 * Déplacer un rendez-vous (patient au téléphone ou au guichet) : un créneau libre du même
 * médecin, en une seule étape. Le nouveau est pris et l'ancien libéré ensemble ; le patient est
 * prévenu « déplacé » et reconfirme la nouvelle heure.
 */
export function RescheduleDialog({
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
  const [done, setDone] = useState<SlotDto | null>(null);
  const tz = doctor.timezone;
  const name = appointment ? `${appointment.patientFirstName} ${appointment.patientLastName}` : '';
  const close = () => {
    setDone(null);
    onClose();
  };
  return (
    <Dialog
      open={appointment !== null}
      onOpenChange={(open) => !open && close()}
      title={t.moveTitle}
      description={appointment ? name : undefined}
      size="lg"
    >
      {appointment &&
        (done ? (
          <div className="space-y-4">
            <Alert tone="success" title={t.moved}>
              {t.movedDetail(name, tc.at(formatDayLong(done.startsAt, tz), formatTime(done.startsAt, tz)))}
            </Alert>
            <div className="flex justify-end">
              <Button onClick={close}>{tc.close}</Button>
            </div>
          </div>
        ) : (
          <MoveForm key={appointment.id} doctor={doctor} appointment={appointment} onMoved={setDone} onCancel={close} />
        ))}
    </Dialog>
  );
}

function MoveForm({
  doctor,
  appointment,
  onMoved,
  onCancel,
}: {
  doctor: DoctorDto;
  appointment: AgendaEntryDto;
  onMoved: (slot: SlotDto) => void;
  onCancel: () => void;
}) {
  const tz = doctor.timezone;
  const t = useText(agendaText);
  const ts = useText(scheduleText);
  const tc = useText(commonText);
  const today = localDate(new Date(), tz);
  const [fromDate, setFromDate] = useState(today);
  const [slot, setSlot] = useState<SlotDto | null>(null);
  const [taken, setTaken] = useState(false);
  const [missing, setMissing] = useState(false);
  // Une clé par créneau choisi : renvoyer le même choix (double clic, réseau) ne déplace qu'une fois.
  const key = useRef(crypto.randomUUID());
  const slots = useFreeSlots(doctor, fromDate, WINDOW_DAYS);
  const move = useRescheduleAppointment(doctor.id);
  const free = (slots.data ?? []).filter((s) => s.id !== appointment.slotId);

  const choose = (s: SlotDto) => {
    setSlot(s);
    setTaken(false);
    setMissing(false);
    key.current = crypto.randomUUID();
  };
  const submit = async () => {
    if (!slot) return setMissing(true);
    try {
      await move.mutateAsync({ id: appointment.id, body: { slotId: slot.id, idempotencyKey: key.current } });
      onMoved(slot);
    } catch (err) {
      if (!slotConflict(err)) return;
      // Pris entre-temps : la liste se recharge, on en choisit un autre.
      setTaken(true);
      setSlot(null);
      void slots.refetch();
    }
  };

  return (
    <div className="space-y-4">
      <p className="font-medium">{t.moveCurrent(tc.at(formatDayLong(appointment.startsAt, tz), formatTime(appointment.startsAt, tz)))}</p>
      <p className="text-sm text-ink-muted">{t.moveHint}</p>

      <label className="flex items-center gap-2 text-sm text-ink-muted">
        {t.moveFrom}
        <Input
          type="date"
          className="h-8 w-40"
          value={fromDate}
          min={today}
          onChange={(e) => {
            if (!e.target.value) return;
            setFromDate(e.target.value < today ? today : e.target.value);
            setSlot(null);
          }}
        />
      </label>

      {taken && <Alert tone="warning">{ts.taken}</Alert>}
      {move.error && !slotConflict(move.error) && <Alert tone="danger">{errorMessage(move.error)}</Alert>}

      <section aria-label={ts.freeSlots} className="max-h-72 space-y-3 overflow-y-auto rounded-md border border-border p-3">
        {slots.isPending ? (
          <Spinner />
        ) : slots.isError ? (
          <Alert tone="danger">{ts.unavailable}</Alert>
        ) : free.length === 0 ? (
          <p className="text-ink-muted">
            {ts.noneBetween(
              formatDayLong(dayBounds(fromDate, tz).from, tz),
              formatDayLong(dayBounds(addDays(fromDate, WINDOW_DAYS - 1), tz).from, tz),
            )}
          </p>
        ) : (
          [...byDay(free, tz)].map(([day, list]) => (
            <div key={day}>
              <p className="mb-1.5 text-sm font-medium capitalize">{formatDayLong(list[0]!.startsAt, tz)}</p>
              <div className="flex flex-wrap gap-1.5">
                {list.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={slot?.id === s.id}
                    aria-label={tc.at(formatDayLong(s.startsAt, tz), formatTime(s.startsAt, tz))}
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
      {missing && <p className="text-sm text-danger">{ts.chooseSlot}</p>}

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t.back}
        </Button>
        <Button loading={move.isPending} onClick={() => void submit()}>
          {t.moveSubmit}
        </Button>
      </div>
    </div>
  );
}
