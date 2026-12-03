import type { AgendaEntryDto, DoctorDto, SlotDto } from '@cura/shared';
import { formatPhone, formatTime } from '@cura/shared';
import { CalendarX, Phone } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { canDo, useAppointmentTypeMap, useVisitTransition } from '@/features/appointments/api';
import { ACTIVE_STATUSES, matchesStatusFilter, SOURCE_LABELS, STATUS, type StatusFilter } from '@/features/appointments/status';
import { useCurrentUser } from '@/features/auth/session';
import { cn } from '@/lib/cn';
import { mergeAgenda, useDayAgenda } from './api';
import { BookingDialog } from './BookingDialog';
import { CancelDialog } from './CancelDialog';
import { StatusFilterBar } from './StatusFilterBar';

/** Vue « Jour » : rendez-vous et créneaux libres dans l'ordre, avec les actions du guichet. */
export interface FilterProps {
  value: StatusFilter;
  onChange: (f: StatusFilter) => void;
}

export function DayView({ doctor, date, today, filter }: { doctor: DoctorDto; date: string; today: string; filter: FilterProps }) {
  const tz = doctor.timezone;
  const { appointments, slots } = useDayAgenda(doctor, date);
  const types = useAppointmentTypeMap(doctor.id);
  const user = useCurrentUser();
  const confirm = useVisitTransition(doctor.id);
  const [booking, setBooking] = useState<SlotDto | null>(null);
  const [cancelling, setCancelling] = useState<AgendaEntryDto | null>(null);
  const isPast = date < today;

  const error = appointments.error ?? slots.error;
  const all = appointments.data ?? [];
  // Un filtre de statut ne montre que les rendez-vous concernés (pas les créneaux libres).
  const items = mergeAgenda(
    all.filter((a) => matchesStatusFilter(a, filter.value)),
    isPast || filter.value !== 'all' ? [] : (slots.data ?? []),
  );

  return (
    <>
      {confirm.error && (
        <Alert tone="danger" title="Action impossible">
          {errorMessage(confirm.error)}
        </Alert>
      )}

      <StatusFilterBar value={filter.value} onChange={filter.onChange} appointments={all} />

      <Card>
        {error ? (
          <ErrorState error={error} onRetry={() => void Promise.all([appointments.refetch(), slots.refetch()])} />
        ) : appointments.isPending || slots.isPending ? (
          <Spinner />
        ) : items.length === 0 && filter.value !== 'all' ? (
          <EmptyState icon={<CalendarX />} title="Aucun rendez-vous pour ce filtre ce jour-là" />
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
    </>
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
      <span className="w-14 font-semibold tabular-nums">{a.slotId ? formatTime(a.startsAt, tz) : ''}</span>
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
