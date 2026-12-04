import type { AppointmentStatus } from '@cura/shared';
import { matchesStatusFilter, STATUS_FILTERS, type StatusFilter } from '@/features/appointments/status';
import { cn } from '@/lib/cn';
import { useText } from '@/i18n';
import { appointmentText } from '@/features/appointments/text';
import { agendaText } from './text';

/** Pastilles de filtre par statut, avec le nombre de rendez-vous de chacune sur la période affichée. */
export function StatusFilterBar({
  value,
  onChange,
  appointments,
}: {
  value: StatusFilter;
  onChange: (f: StatusFilter) => void;
  appointments: readonly { status: AppointmentStatus; slotId: string | null }[];
}) {
  const t = useText(agendaText);
  const ta = useText(appointmentText);
  return (
    <div role="radiogroup" aria-label={t.filterBy} className="flex flex-wrap gap-1.5">
      {STATUS_FILTERS.map((f) => {
        const count = appointments.filter((a) => matchesStatusFilter(a, f.id)).length;
        const selected = value === f.id;
        return (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${ta.filters[f.id]} (${count})`}
            onClick={() => onChange(f.id)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
              selected
                ? 'border-primary bg-primary text-primary-ink'
                : 'border-border-strong bg-surface text-ink-muted hover:bg-surface-muted',
              !selected && count === 0 && f.id !== 'all' && 'opacity-50',
            )}
          >
            {ta.filters[f.id]}
            <span className={cn('tabular-nums', selected ? 'opacity-90' : 'text-ink-subtle')} aria-hidden>
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
