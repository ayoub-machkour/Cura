import type { DoctorDto } from '@cura/shared';
import { addDays, formatDayLong, localDate } from '@cura/shared';
import { CalendarDays, CalendarSearch, ChevronLeft, ChevronRight, Columns3, List } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { ACTIVE_STATUSES, isStatusFilter, type StatusFilter } from '@/features/appointments/status';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useDoctorLive } from '@/lib/realtime';
import { cn } from '@/lib/cn';
import { useDayAgenda, weekStart } from './api';
import { DayView } from './DayView';
import { FreeSlotsView } from './FreeSlotsView';
import { WeekGrid, WeekList } from './WeekViews';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const VIEWS = [
  { id: 'jour', label: 'Jour', icon: CalendarDays },
  { id: 'semaine', label: 'Semaine', icon: Columns3 },
  { id: 'liste', label: 'Liste', icon: List },
  { id: 'libres', label: 'Créneaux libres', icon: CalendarSearch },
] as const;
export type AgendaView = (typeof VIEWS)[number]['id'];
const isView = (v: string | null): v is AgendaView => VIEWS.some((x) => x.id === v);

/** Vue préférée de chacun, mémorisée sur le poste (l'adresse reste prioritaire : lien partagé). */
const viewKey = (userId: string) => `cura.agenda.view.${userId}`;
function rememberedView(userId: string): AgendaView {
  try {
    const v = localStorage.getItem(viewKey(userId));
    return isView(v) ? v : 'jour';
  } catch {
    return 'jour';
  }
}

export function AgendaPage() {
  const { doctor, isLoading } = useDoctorContext();
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title="Aucun médecin actif" />;
  return <Agenda doctor={doctor} />;
}

function Agenda({ doctor }: { doctor: DoctorDto }) {
  const tz = doctor.timezone;
  const user = useCurrentUser();
  const today = localDate(new Date(), tz);
  const [params, setParams] = useSearchParams();
  const requested = params.get('jour');
  const date = requested && DATE_RE.test(requested) ? requested : today;
  const requestedView = params.get('vue');
  const view: AgendaView = isView(requestedView) ? requestedView : rememberedView(user.id);
  const start = weekStart(date);
  // Filtre de statut : dans l'adresse, il suit d'une vue à l'autre (« les annulés de la semaine »).
  const requestedStatus = params.get('statut');
  const status: StatusFilter = isStatusFilter(requestedStatus) ? requestedStatus : 'all';

  /**
   * Adresse partageable. La vue n'y est omise que si c'est « Jour » ET la vue mémorisée : ouvrir une
   * journée depuis la semaine ne doit pas renvoyer sur la vue mémorisée.
   */
  const go = (next: { date?: string; view?: AgendaView; status?: StatusFilter }) => {
    const d = next.date ?? date;
    const v = next.view ?? view;
    const st = next.status ?? status;
    const implicit = v === 'jour' && rememberedView(user.id) === 'jour';
    setParams(
      { ...(d === today ? {} : { jour: d }), ...(implicit ? {} : { vue: v }), ...(st === 'all' ? {} : { statut: st }) },
      { replace: true },
    );
  };
  const filter = { value: status, onChange: (st: StatusFilter) => go({ status: st }) };
  const chooseView = (v: AgendaView) => {
    try {
      localStorage.setItem(viewKey(user.id), v);
    } catch {
      // Stockage indisponible : la vue vaut pour cette page seulement.
    }
    go({ view: v });
  };
  const step = view === 'jour' ? 1 : 7;
  // Recherche de disponibilités : jamais dans le passé.
  const searchFrom = date < today ? today : date;
  const isCurrent = view === 'jour' ? date === today : start === weekStart(today);

  useDoctorLive(doctor.id);

  return (
    <div className={cn('mx-auto space-y-6', view === 'jour' ? 'max-w-4xl' : 'max-w-7xl')}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Agenda</h1>
          {view === 'jour' ? (
            <DaySummary doctor={doctor} date={date} />
          ) : view === 'libres' ? (
            <p className="mt-0.5 text-ink-muted">À partir du {formatDayLong(`${searchFrom}T12:00:00Z`, 'UTC')}</p>
          ) : (
            <p className="mt-0.5 text-ink-muted first-letter:uppercase">
              Semaine du {formatDayLong(`${start}T12:00:00Z`, 'UTC')} au {formatDayLong(`${addDays(start, 6)}T12:00:00Z`, 'UTC')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Affichage" className="flex rounded-md bg-surface-muted p-0.5">
            {VIEWS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={view === id}
                onClick={() => chooseView(id)}
                className={cn(
                  'flex cursor-pointer items-center gap-1.5 rounded px-3 py-1 text-xs font-medium text-ink-muted',
                  view === id && 'bg-surface text-ink shadow-card',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <Button
            variant="secondary"
            size="sm"
            aria-label={view === 'jour' ? 'Jour précédent' : 'Semaine précédente'}
            onClick={() => go({ date: addDays(date, -step) })}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="secondary" size="sm" onClick={() => go({ date: today })} disabled={isCurrent}>
            {view === 'jour' ? 'Aujourd’hui' : 'Cette semaine'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={view === 'jour' ? 'Jour suivant' : 'Semaine suivante'}
            onClick={() => go({ date: addDays(date, step) })}
          >
            <ChevronRight className="size-4" />
          </Button>
          <label className="sr-only" htmlFor="agenda-date">
            Aller au
          </label>
          <Input
            id="agenda-date"
            type="date"
            value={date}
            onChange={(e) => DATE_RE.test(e.target.value) && go({ date: e.target.value })}
            className="h-8 w-40"
          />
        </div>
      </div>

      {view === 'jour' && <DayView doctor={doctor} date={date} today={today} filter={filter} />}
      {view === 'semaine' && (
        <WeekGrid doctor={doctor} start={start} today={today} filter={filter} onOpenDay={(d) => go({ date: d, view: 'jour' })} />
      )}
      {view === 'libres' && <FreeSlotsView doctor={doctor} from={searchFrom} />}
      {view === 'liste' && (
        <WeekList doctor={doctor} start={start} today={today} filter={filter} onOpenDay={(d) => go({ date: d, view: 'jour' })} />
      )}
    </div>
  );
}

/** « Mardi 20 juin 2030 · 4 rendez-vous · 6 créneau(x) libre(s) » (mêmes requêtes que la vue, en cache). */
function DaySummary({ doctor, date }: { doctor: DoctorDto; date: string }) {
  const { appointments, slots } = useDayAgenda(doctor, date);
  const active = (appointments.data ?? []).filter((a) => ACTIVE_STATUSES.has(a.status)).length;
  return (
    <p className="mt-0.5 text-ink-muted first-letter:uppercase">
      {formatDayLong(`${date}T12:00:00Z`, 'UTC')} · {active} rendez-vous · {slots.data?.length ?? 0} créneau(x) libre(s)
    </p>
  );
}
