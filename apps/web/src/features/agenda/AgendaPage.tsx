import type { AgendaEntryDto, DoctorDto, SlotDto } from '@cura/shared';
import { CalendarX, ChevronLeft, ChevronRight, Phone } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { canDo, useAppointmentTypeMap, useVisitTransition } from '@/features/appointments/api';
import { ACTIVE_STATUSES, SOURCE_LABELS, STATUS } from '@/features/appointments/status';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { addDays, formatDayLong, formatTime, localDate } from '@cura/shared';
import { formatPhone } from '@cura/shared';
import { useDoctorLive } from '@/lib/realtime';
import { cn } from '@/lib/cn';
import { mergeAgenda, useDayAgenda } from './api';
import { BookingDialog } from './BookingDialog';
import { CancelDialog } from './CancelDialog';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function AgendaPage() {
  const { doctor, isLoading } = useDoctorContext();
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title="Aucun médecin actif" />;
  return <Agenda doctor={doctor} />;
}

function Agenda({ doctor }: { doctor: DoctorDto }) {
  const tz = doctor.timezone;
  const today = localDate(new Date(), tz);
  const [params, setParams] = useSearchParams();
  const requested = params.get('jour');
  const date = requested && DATE_RE.test(requested) ? requested : today;
  const setDate = (d: string) => setParams(d === today ? {} : { jour: d }, { replace: true });

  useDoctorLive(doctor.id);
  const { appointments, slots } = useDayAgenda(doctor, date);
  const types = useAppointmentTypeMap(doctor.id);
  const user = useCurrentUser();
  const confirm = useVisitTransition(doctor.id);
  const [booking, setBooking] = useState<SlotDto | null>(null);
  const [cancelling, setCancelling] = useState<AgendaEntryDto | null>(null);
  const isPast = date < today;

  const error = appointments.error ?? slots.error;
  const items = mergeAgenda(appointments.data ?? [], isPast ? [] : (slots.data ?? []));
  const active = (appointments.data ?? []).filter((a) => ACTIVE_STATUSES.has(a.status)).length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Agenda</h1>
          <p className="mt-0.5 text-ink-muted first-letter:uppercase">
            {formatDayLong(`${date}T12:00:00Z`, 'UTC')} · {active} rendez-vous · {slots.data?.length ?? 0} créneau(x) libre(s)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" aria-label="Jour précédent" onClick={() => setDate(addDays(date, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setDate(today)} disabled={date === today}>
            Aujourd’hui
          </Button>
          <Button variant="secondary" size="sm" aria-label="Jour suivant" onClick={() => setDate(addDays(date, 1))}>
            <ChevronRight className="size-4" />
          </Button>
          <label className="sr-only" htmlFor="agenda-date">
            Aller au
          </label>
          <Input
            id="agenda-date"
            type="date"
            value={date}
            onChange={(e) => DATE_RE.test(e.target.value) && setDate(e.target.value)}
            className="h-8 w-40"
          />
        </div>
      </div>

      {confirm.error && (
        <Alert tone="danger" title="Action impossible">
          {errorMessage(confirm.error)}
        </Alert>
      )}

      <Card>
        {error ? (
          <ErrorState error={error} onRetry={() => void Promise.all([appointments.refetch(), slots.refetch()])} />
        ) : appointments.isPending || slots.isPending ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState icon={<CalendarX />} title="Aucun créneau ce jour-là">
            {canDo(user.role, 'book') && user.role !== 'doctor' ? 'Générez des créneaux depuis la page « Créneaux ».' : null}
          </EmptyState>
        ) : (
          <ul aria-label="Journée" className="divide-y divide-border">
            {items.map((item) =>
              item.kind === 'free' ? (
                <li
                  key={`s-${item.slot.id}`}
                  aria-label={`Libre ${formatTime(item.at, tz)}`}
                  className="flex items-center gap-4 px-5 py-2.5"
                >
                  <span className="w-14 font-medium text-ink-muted tabular-nums">{formatTime(item.at, tz)}</span>
                  <span className="flex-1 text-ink-subtle">Libre</span>
                  {canDo(user.role, 'book') && (
                    <Button size="sm" variant="secondary" onClick={() => setBooking(item.slot)}>
                      Réserver
                    </Button>
                  )}
                </li>
              ) : (
                <AppointmentRow
                  key={`a-${item.appointment.id}`}
                  appointment={item.appointment}
                  tz={tz}
                  typeLabel={types.get(item.appointment.appointmentTypeId)?.label}
                  color={types.get(item.appointment.appointmentTypeId)?.colorHex}
                  canConfirm={canDo(user.role, 'confirm') && item.appointment.status === 'scheduled'}
                  canCancel={canDo(user.role, 'cancel') && ['scheduled', 'confirmed'].includes(item.appointment.status) && !isPast}
                  confirming={confirm.isPending && confirm.variables?.id === item.appointment.id}
                  onConfirm={() => confirm.mutate({ id: item.appointment.id, action: 'confirm', version: item.appointment.version })}
                  onCancel={() => setCancelling(item.appointment)}
                />
              ),
            )}
          </ul>
        )}
      </Card>

      <BookingDialog doctor={doctor} slot={booking} onClose={() => setBooking(null)} />
      <CancelDialog doctor={doctor} appointment={cancelling} onClose={() => setCancelling(null)} />
    </div>
  );
}

function AppointmentRow({
  appointment: a,
  tz,
  typeLabel,
  color,
  canConfirm,
  canCancel,
  confirming,
  onConfirm,
  onCancel,
}: {
  appointment: AgendaEntryDto;
  tz: string;
  typeLabel?: string;
  color?: string;
  canConfirm: boolean;
  canCancel: boolean;
  confirming: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const inactive = !ACTIVE_STATUSES.has(a.status) && a.status !== 'completed';
  return (
    <li
      aria-label={`${a.patientFirstName} ${a.patientLastName}`}
      className={cn('flex items-center gap-4 px-5 py-3', inactive && 'opacity-60')}
    >
      <span className="w-14 font-semibold tabular-nums">{a.slotId ? formatTime(a.startsAt, tz) : '—'}</span>
      <span className="h-9 w-1 shrink-0 rounded-full" style={{ backgroundColor: color ?? 'var(--color-border-strong)' }} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={cn('truncate font-medium', a.status === 'cancelled' && 'line-through')}>
            {a.patientFirstName} {a.patientLastName}
          </p>
          <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
          {!a.slotId && <Badge tone="warning">Sans RDV</Badge>}
          {a.followUpOfId && <Badge tone="info">Contrôle</Badge>}
        </div>
        <p className="flex flex-wrap items-center gap-x-2 truncate text-xs text-ink-muted">
          {typeLabel && <span>{typeLabel}</span>}
          <span className="inline-flex items-center gap-1">
            <Phone className="size-3" aria-hidden />
            {formatPhone(a.patientPhone)}
          </span>
          <span>· {SOURCE_LABELS[a.source]}</span>
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {canConfirm && (
          <Button size="sm" variant="secondary" loading={confirming} onClick={onConfirm}>
            Confirmer
          </Button>
        )}
        {canCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
      </div>
    </li>
  );
}
