import type { AgendaEntryDto, DoctorDto, SlotDto } from '@cura/shared';
import { formatPhone, formatTime, localDate } from '@cura/shared';
import { CalendarX } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { useAppointmentTypeMap } from '@/features/appointments/api';
import { ACTIVE_STATUSES, matchesStatusFilter, STATUS } from '@/features/appointments/status';
import { cn } from '@/lib/cn';
import { byDay, daysFrom, useRangeAgenda } from './api';
import type { FilterProps } from './DayView';
import { StatusFilterBar } from './StatusFilterBar';

const WEEK = 7;
const dayHeader = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayShort = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

interface WeekProps {
  doctor: DoctorDto;
  start: string;
  today: string;
  onOpenDay: (day: string) => void;
  filter: FilterProps;
}

function useWeek(doctor: DoctorDto, start: string) {
  const { appointments, slots } = useRangeAgenda(doctor, start, WEEK);
  return {
    error: appointments.error ?? slots.error,
    pending: appointments.isPending || slots.isPending,
    retry: () => void Promise.all([appointments.refetch(), slots.refetch()]),
    appointments: appointments.data ?? [],
    slots: slots.data ?? [],
  };
}

/** Vue « Semaine » : une colonne par jour, les rendez-vous actifs et le nombre de créneaux libres. */
export function WeekGrid({ doctor, start, today, onOpenDay, filter }: WeekProps) {
  const tz = doctor.timezone;
  const week = useWeek(doctor, start);
  const types = useAppointmentTypeMap(doctor.id);
  if (week.error) return <ErrorState error={week.error} onRetry={week.retry} />;
  if (week.pending) return <Spinner />;

  // Sans filtre : rendez-vous actifs et terminés (les annulés encombrent la grille) ; avec filtre : ceux du filtre.
  const appointments = byDay(
    week.appointments.filter((a) =>
      filter.value === 'all' ? ACTIVE_STATUSES.has(a.status) || a.status === 'completed' : matchesStatusFilter(a, filter.value),
    ),
    tz,
  );
  const free = byDay<SlotDto>(filter.value === 'all' ? week.slots : [], tz);

  return (
    <div className="space-y-4">
      <StatusFilterBar value={filter.value} onChange={filter.onChange} appointments={week.appointments} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
        {daysFrom(start, WEEK).map((day) => {
          const list = appointments.get(day) ?? [];
          const freeCount = day < today ? 0 : (free.get(day)?.length ?? 0);
          return (
            <section
              key={day}
              aria-label={dayHeader.format(noon(day))}
              className={cn('flex min-h-32 flex-col rounded-lg border border-border bg-surface', day === today && 'border-primary')}
            >
              <button
                type="button"
                onClick={() => onOpenDay(day)}
                aria-label={`Ouvrir la journée du ${dayHeader.format(noon(day))}`}
                className={cn(
                  'cursor-pointer rounded-t-lg border-b border-border px-3 py-2 text-left text-sm font-semibold capitalize hover:bg-surface-muted',
                  day === today && 'bg-primary-soft text-primary',
                )}
              >
                {dayHeader.format(noon(day))}
              </button>
              <ul className="flex-1 space-y-1 p-2">
                {list.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => onOpenDay(day)}
                      className="flex w-full cursor-pointer items-start gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-surface-muted"
                    >
                      <span
                        className="mt-0.5 h-3.5 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: types.get(a.appointmentTypeId)?.colorHex ?? 'var(--color-border-strong)' }}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="font-semibold tabular-nums">{a.slotId ? formatTime(a.startsAt, tz) : 'Sans RDV'}</span>{' '}
                        <span className="block truncate">
                          {a.patientFirstName} {a.patientLastName}
                        </span>
                        {a.status === 'scheduled' && <span className="text-warning">À confirmer</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="border-t border-border px-3 py-1.5 text-xs text-ink-muted">
                {list.length} RDV{freeCount > 0 ? ` · ${freeCount} libre${freeCount > 1 ? 's' : ''}` : ''}
              </p>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Vue « Liste » : tous les rendez-vous de la semaine en tableau (idéal pour appeler les patients). */
export function WeekList({ doctor, start, onOpenDay, filter }: WeekProps) {
  const tz = doctor.timezone;
  const week = useWeek(doctor, start);
  const types = useAppointmentTypeMap(doctor.id);
  if (week.error) return <ErrorState error={week.error} onRetry={week.retry} />;
  if (week.pending) return <Spinner />;

  const rows: AgendaEntryDto[] = week.appointments
    .filter((a) => matchesStatusFilter(a, filter.value))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return (
    <div className="space-y-4">
      <StatusFilterBar value={filter.value} onChange={filter.onChange} appointments={week.appointments} />
      <Card className="overflow-x-auto">
        {rows.length === 0 ? (
          <EmptyState
            icon={<CalendarX />}
            title={filter.value === 'all' ? 'Aucun rendez-vous cette semaine' : 'Aucun rendez-vous pour ce filtre cette semaine'}
          />
        ) : (
          <table className="w-full text-left">
            <thead className="border-b border-border text-xs text-ink-muted">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Jour
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Heure
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Patient
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Téléphone
                </th>
                <th scope="col" className="hidden px-4 py-2.5 font-medium md:table-cell">
                  Soin
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Statut
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((a) => {
                const day = localDate(new Date(a.startsAt), tz);
                return (
                  <tr
                    key={a.id}
                    className={cn('hover:bg-surface-muted', !ACTIVE_STATUSES.has(a.status) && a.status !== 'completed' && 'opacity-60')}
                  >
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenDay(day)}
                        className="cursor-pointer font-medium text-primary capitalize hover:underline"
                        aria-label={`Ouvrir la journée du ${dayHeader.format(noon(day))}`}
                      >
                        {dayShort.format(noon(day))}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{a.slotId ? formatTime(a.startsAt, tz) : 'Sans RDV'}</td>
                    <td className={cn('px-4 py-2.5', a.status === 'cancelled' && 'line-through')}>
                      {a.patientFirstName} {a.patientLastName}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">{formatPhone(a.patientPhone)}</td>
                    <td className="hidden px-4 py-2.5 text-ink-muted md:table-cell">{types.get(a.appointmentTypeId)?.label ?? ''}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
