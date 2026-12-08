import type { AgendaEntryDto, DoctorDto, SlotDto } from '@cura/shared';
import { formatTime } from '@cura/shared';
import { CalendarX, Phone } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { canDo, useAppointmentTypeMap, useVisitTransition } from '@/features/appointments/api';
import { ACTIVE_STATUSES, matchesStatusFilter, STATUS, type StatusFilter } from '@/features/appointments/status';
import { useCurrentUser } from '@/features/auth/session';
import { cn } from '@/lib/cn';
import { mergeAgenda, useDayAgenda } from './api';
import { BookingDialog } from './BookingDialog';
import { CancelDialog } from './CancelDialog';
import { RescheduleDialog } from './RescheduleDialog';
import { StatusFilterBar } from './StatusFilterBar';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { appointmentText } from '@/features/appointments/text';
import { agendaText } from './text';
import { PhoneNumber } from '@/components/ui/phone';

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
  const t = useText(agendaText);
  const tc = useText(commonText);
  const confirm = useVisitTransition(doctor.id);
  const [booking, setBooking] = useState<SlotDto | null>(null);
  const [cancelling, setCancelling] = useState<AgendaEntryDto | null>(null);
  const [moving, setMoving] = useState<AgendaEntryDto | null>(null);
  const isPast = date < today;

  const error = appointments.error ?? slots.error;
  const all = appointments.data ?? [];
  // Un filtre de statut ne montre que les rendez-vous concernés (pas les créneaux libres).
  const items = mergeAgenda(
    all.filter((a) => matchesStatusFilter(a, filter.value)),
    isPast || filter.value !== 'all' ? [] : (slots.data ?? []),
  );

  return (
    <div className="space-y-4">
      {confirm.error && (
        <Alert tone="danger" title={tc.actionFailed}>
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
          <EmptyState icon={<CalendarX />} title={t.noneForFilterDay} />
        ) : items.length === 0 ? (
          <EmptyState icon={<CalendarX />} title={t.noSlotDay}>
            {canDo(user.role, 'book') && user.role !== 'doctor' ? t.generateSlots : null}
          </EmptyState>
        ) : (
          <ul aria-label={t.dayLabel} className="divide-y divide-border">
            {items.map((item) =>
              item.kind === 'free' ? (
                <li
                  key={`s-${item.slot.id}`}
                  aria-label={t.freeAt(formatTime(item.at, tz))}
                  className="flex items-center gap-4 px-5 py-2.5"
                >
                  <span className="w-14 font-medium text-ink-muted tabular-nums">{formatTime(item.at, tz)}</span>
                  <span className="flex-1 text-ink-subtle">{t.free}</span>
                  {canDo(user.role, 'book') && (
                    <Button size="sm" variant="secondary" onClick={() => setBooking(item.slot)}>
                      {t.book}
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
                  onMove={() => setMoving(item.appointment)}
                />
              ),
            )}
          </ul>
        )}
      </Card>

      <BookingDialog doctor={doctor} slot={booking} onClose={() => setBooking(null)} />
      <CancelDialog doctor={doctor} appointment={cancelling} onClose={() => setCancelling(null)} />
      <RescheduleDialog doctor={doctor} appointment={moving} onClose={() => setMoving(null)} />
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
  onMove,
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
  onMove: () => void;
}) {
  const t = useText(agendaText);
  const ta = useText(appointmentText);
  const inactive = !ACTIVE_STATUSES.has(a.status) && a.status !== 'completed';
  return (
    <li
      aria-label={`${a.patientFirstName} ${a.patientLastName}`}
      className={cn('flex flex-wrap items-center gap-4 px-5 py-3', inactive && 'opacity-60')}
    >
      <span className="w-14 font-semibold tabular-nums">{a.slotId ? formatTime(a.startsAt, tz) : ''}</span>
      <span className="h-9 w-1 shrink-0 rounded-full" style={{ backgroundColor: color ?? 'var(--color-border-strong)' }} aria-hidden />
      <div className="min-w-48 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={cn('truncate font-medium', a.status === 'cancelled' && 'line-through')}>
            {a.patientFirstName} {a.patientLastName}
          </p>
          <Badge tone={STATUS[a.status].tone}>{ta.status[a.status]}</Badge>
          {!a.slotId && <Badge tone="warning">{t.walkIn}</Badge>}
          {a.followUpOfId && <Badge tone="info">{t.followUp}</Badge>}
        </div>
        <p className="flex flex-wrap items-center gap-x-2 truncate text-xs text-ink-muted">
          {typeLabel && <span>{typeLabel}</span>}
          <span className="inline-flex items-center gap-1">
            <Phone className="size-3" aria-hidden />
            <PhoneNumber value={a.patientPhone} />
          </span>
          <span>· {ta.source[a.source]}</span>
        </p>
        {a.note && (
          <p className="mt-1 rounded bg-surface-muted px-2 py-1 text-sm whitespace-pre-line text-ink">
            <span className="font-medium">{t.noteLabel}</span> {a.note}
          </p>
        )}
      </div>
      <div className="ms-auto flex max-w-full flex-wrap justify-end gap-2">
        {canConfirm && (
          <Button size="sm" variant="secondary" loading={confirming} onClick={onConfirm}>
            {t.confirm}
          </Button>
        )}
        {canCancel && a.slotId && (
          <Button size="sm" variant="secondary" onClick={onMove} aria-label={t.moveOf(`${a.patientFirstName} ${a.patientLastName}`)}>
            {t.move}
          </Button>
        )}
        {canCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t.cancel}
          </Button>
        )}
      </div>
    </li>
  );
}
