/**
 * Tableau de bord du médecin : son activité sur une période, comparée à la période précédente.
 * Réservé au médecin (l'API refuse le secrétariat, l'administrateur et le remplaçant).
 * Uniquement des agrégats : aucun nom de patient, aucune donnée médicale.
 */
import { addDays, type DoctorStatsDto, formatPrice, type StatsDayDto, type StatsSummaryDto } from '@cura/shared';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { cn } from '@/lib/cn';
import { PERIODS, type PeriodKey, periodRange, useDoctorStats } from './api';

const STATUS = {
  completed: { label: 'Reçus', color: 'var(--color-status-completed)' },
  noShow: { label: 'Absents', color: 'var(--color-status-no-show)' },
  cancelled: { label: 'Annulés', color: 'var(--color-status-cancelled)' },
  pending: { label: 'À venir', color: 'var(--color-status-scheduled)' },
} as const;
type Segment = keyof typeof STATUS;
const SEGMENTS = Object.keys(STATUS) as Segment[];

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const fmtPct = (v: number | null) => (v === null ? '–' : `${Math.round(v)} %`);
const fmtMin = (v: number | null) => (v === null ? '–' : `${Math.round(v)} min`);
const dayDate = (d: string) => new Date(`${d}T00:00:00Z`);
const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions) => dayDate(d).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...opts });

export function DashboardPage() {
  const { doctor, isLoading } = useDoctorContext();
  const [period, setPeriod] = useState<PeriodKey>('30d');
  // Bornes figées à l'ouverture de la page et à chaque changement de période.
  const range = useMemo(() => (doctor ? periodRange(period, new Date(), doctor.timezone) : null), [period, doctor]);
  if (isLoading) return <Spinner />;
  if (!doctor || !range) return <EmptyState title="Aucun médecin lié à ce compte" />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Tableau de bord</h1>
          <p className="text-ink-muted">
            Votre activité du {fmtDay(range.from, { day: 'numeric', month: 'long', year: 'numeric' })} au{' '}
            {fmtDay(range.to, { day: 'numeric', month: 'long', year: 'numeric' })}, comparée à la période précédente. Visible par vous seul.
          </p>
        </div>
        <div role="group" aria-label="Période" className="flex flex-wrap gap-1 rounded-md border border-border bg-surface p-1">
          {PERIODS.map((p) => (
            <Button
              key={p.key}
              size="sm"
              variant={p.key === period ? 'primary' : 'ghost'}
              aria-pressed={p.key === period}
              onClick={() => setPeriod(p.key)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      </div>
      <Stats range={range} />
    </div>
  );
}

function Stats({ range }: { range: { from: string; to: string } }) {
  const stats = useDoctorStats(range);
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />;
  if (stats.isPending) return <Spinner />;
  const data = stats.data;
  return (
    <div className={cn('space-y-5 transition-opacity', stats.isPlaceholderData && 'opacity-60')}>
      <Kpis s={data.summary} p={data.previous} />
      <Activity data={data} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Sources s={data.summary} />
        <Losses s={data.summary} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Cares data={data} />
        <AppAdoption data={data} />
      </div>
      <BusyHours data={data} />
    </div>
  );
}

// --- Indicateurs -------------------------------------------------------------

interface Kpi {
  label: string;
  value: string;
  hint: string;
  /** Variation : en % pour un volume, en points pour un taux. */
  delta: { value: number; unit: '%' | 'pts' } | null;
  /** Une hausse est-elle une bonne nouvelle ? */
  upIsGood: boolean;
}

const volumeDelta = (cur: number, prev: number): Kpi['delta'] => (prev > 0 ? { value: ((cur - prev) / prev) * 100, unit: '%' } : null);
const rateDelta = (cur: number | null, prev: number | null): Kpi['delta'] =>
  cur !== null && prev !== null ? { value: cur - prev, unit: 'pts' } : null;
const noShowRate = (s: StatsSummaryDto) => pct(s.noShow, s.completed + s.noShow);
const cancelRate = (s: StatsSummaryDto) => pct(s.cancelledByPatient + s.cancelledByPractice, s.total);
const fillRate = (s: StatsSummaryDto) => pct(s.bookedSlots, s.slots);

function Kpis({ s, p }: { s: StatsSummaryDto; p: StatsSummaryDto }) {
  const kpis: Kpi[] = [
    {
      label: 'Patients reçus',
      value: String(s.completed),
      hint: `dont ${s.walkIns} sans rendez-vous`,
      delta: volumeDelta(s.completed, p.completed),
      upIsGood: true,
    },
    {
      label: 'Nouveaux patients',
      value: String(s.newPatients),
      hint: 'première visite chez vous',
      delta: volumeDelta(s.newPatients, p.newPatients),
      upIsGood: true,
    },
    {
      label: 'Revenu estimé',
      value: formatPrice(s.estimatedRevenueCents),
      hint: 'tarifs des soins terminés',
      delta: volumeDelta(s.estimatedRevenueCents, p.estimatedRevenueCents),
      upIsGood: true,
    },
    {
      label: 'Taux de remplissage',
      value: fmtPct(fillRate(s)),
      hint: `${s.bookedSlots} créneaux pris sur ${s.slots}`,
      delta: rateDelta(fillRate(s), fillRate(p)),
      upIsGood: true,
    },
    {
      label: 'Absences',
      value: fmtPct(noShowRate(s)),
      hint: `${s.noShow} patients non venus`,
      delta: rateDelta(noShowRate(s), noShowRate(p)),
      upIsGood: false,
    },
    {
      label: 'Annulations',
      value: fmtPct(cancelRate(s)),
      hint: `${s.cancelledByPatient + s.cancelledByPractice} rendez-vous annulés`,
      delta: rateDelta(cancelRate(s), cancelRate(p)),
      upIsGood: false,
    },
    {
      label: 'Attente moyenne',
      value: fmtMin(s.avgWaitMinutes),
      hint: 'de l’heure prévue à l’entrée',
      delta: s.avgWaitMinutes !== null && p.avgWaitMinutes !== null ? { value: s.avgWaitMinutes - p.avgWaitMinutes, unit: 'pts' } : null,
      upIsGood: false,
    },
    {
      label: 'Durée de consultation',
      value: fmtMin(s.avgConsultationMinutes),
      hint: 'en moyenne',
      delta: null,
      upIsGood: true,
    },
  ];
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Indicateurs">
      {kpis.map((k) => (
        <li key={k.label}>
          <Card className="h-full p-4">
            <p className="text-sm text-ink-muted">{k.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{k.value}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
              <span>{k.hint}</span>
              <Trend kpi={k} />
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Trend({ kpi }: { kpi: Kpi }) {
  if (!kpi.delta) return null;
  const { value, unit } = kpi.delta;
  const rounded = Math.round(value);
  const suffix = kpi.label.startsWith('Attente') ? ' min' : unit === '%' ? ' %' : ' pts';
  if (rounded === 0) {
    return (
      <span className="inline-flex items-center gap-0.5">
        <Minus aria-hidden className="size-3" /> stable
      </span>
    );
  }
  const good = rounded > 0 === kpi.upIsGood;
  const Icon = rounded > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn('inline-flex items-center gap-0.5 font-medium', good ? 'text-success' : 'text-danger')}>
      <Icon aria-hidden className="size-3" />
      {rounded > 0 ? '+' : '−'}
      {Math.abs(rounded)}
      {suffix} <span className="font-normal text-ink-muted">vs période précédente</span>
    </span>
  );
}

// --- Activité dans le temps ----------------------------------------------------

interface Bucket {
  label: string;
  title: string;
  values: Record<Segment, number>;
}

/** Jours si la période est courte, semaines jusqu'à 4 mois, mois au-delà. Les jours vides comptent. */
export function bucketDays(from: string, to: string, days: StatsDayDto[]): Bucket[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const length = Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / 86_400_000) + 1;
  const unit = length <= 31 ? 'day' : length <= 120 ? 'week' : 'month';
  const buckets = new Map<string, Bucket>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const weekday = (dayDate(d).getUTCDay() + 6) % 7;
    const key = unit === 'day' ? d : unit === 'week' ? addDays(d, -weekday) : d.slice(0, 7);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        label:
          unit === 'day'
            ? fmtDay(d, { day: '2-digit', month: '2-digit' })
            : unit === 'week'
              ? fmtDay(key, { day: 'numeric', month: 'short' })
              : fmtDay(`${key}-01`, { month: 'short' }),
        title:
          unit === 'day'
            ? fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })
            : unit === 'week'
              ? `Semaine du ${fmtDay(key, { day: 'numeric', month: 'long' })}`
              : fmtDay(`${key}-01`, { month: 'long', year: 'numeric' }),
        values: { completed: 0, noShow: 0, cancelled: 0, pending: 0 },
      };
      buckets.set(key, bucket);
    }
    const day = byDate.get(d);
    if (day) {
      bucket.values.completed += day.completed;
      bucket.values.noShow += day.noShow;
      bucket.values.cancelled += day.cancelled;
      bucket.values.pending += day.total - day.completed - day.noShow - day.cancelled;
    }
  }
  return [...buckets.values()];
}

const total = (b: Bucket) => SEGMENTS.reduce((sum, k) => sum + b.values[k], 0);

function Activity({ data }: { data: DoctorStatsDto }) {
  const buckets = useMemo(() => bucketDays(data.from, data.to, data.days), [data]);
  const [hovered, setHovered] = useState<number | null>(null);
  const max = Math.max(1, ...buckets.map(total));
  const shown = hovered !== null ? buckets[hovered] : null;
  const labelEvery = Math.ceil(buckets.length / 12);
  return (
    <Card>
      <CardHeader
        title="Rendez-vous dans le temps"
        description="Chaque barre : les rendez-vous prévus ce jour-là, selon ce qu’ils sont devenus."
        actions={<Legend />}
      />
      <CardBody>
        <div className="mb-2 h-10 text-sm" aria-live="polite">
          {shown ? (
            <p>
              <span className="font-medium">{shown.title}</span>
              <span className="text-ink-muted"> · {total(shown)} rendez-vous</span>
              <br />
              <span className="text-ink-muted">{SEGMENTS.map((k) => `${STATUS[k].label} ${shown.values[k]}`).join(' · ')}</span>
            </p>
          ) : (
            <p className="text-ink-muted">Survolez une barre pour le détail.</p>
          )}
        </div>
        <div
          role="img"
          aria-label={`Rendez-vous par ${buckets.length > 31 ? 'période' : 'jour'} : ${buckets.map((b) => `${b.title} ${total(b)}`).join(', ')}`}
          className="flex h-44 items-end gap-0.5 border-b border-border"
          onMouseLeave={() => setHovered(null)}
        >
          {buckets.map((b, i) => (
            <div
              key={b.title}
              className={cn('flex h-full min-w-0 flex-1 flex-col justify-end', hovered === i && 'bg-surface-muted')}
              onMouseEnter={() => setHovered(i)}
            >
              <div
                className="mx-auto flex w-full max-w-8 flex-col-reverse gap-0.5 overflow-hidden rounded-t"
                style={{ height: `${(total(b) / max) * 100}%` }}
              >
                {SEGMENTS.filter((k) => b.values[k] > 0).map((k) => (
                  <div key={k} style={{ flexGrow: b.values[k], background: STATUS[k].color }} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-0.5 text-[11px] text-ink-subtle" aria-hidden>
          {buckets.map((b, i) => (
            <span key={b.title} className="min-w-0 flex-1 truncate text-center">
              {i % labelEvery === 0 ? b.label : ''}
            </span>
          ))}
        </div>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-ink-muted">Voir le tableau</summary>
          <table className="mt-2 w-full text-left tabular-nums">
            <thead className="text-ink-muted">
              <tr>
                <th className="py-1 font-medium">Période</th>
                {SEGMENTS.map((k) => (
                  <th key={k} className="py-1 font-medium">
                    {STATUS[k].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buckets
                .filter((b) => total(b) > 0)
                .map((b) => (
                  <tr key={b.title} className="border-t border-border">
                    <td className="py-1">{b.title}</td>
                    {SEGMENTS.map((k) => (
                      <td key={k} className="py-1">
                        {b.values[k]}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </details>
      </CardBody>
    </Card>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-ink-muted" aria-label="Légende">
      {SEGMENTS.map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-sm" style={{ background: STATUS[k].color }} />
          {STATUS[k].label}
        </li>
      ))}
    </ul>
  );
}

// --- Barres horizontales -------------------------------------------------------

function BarList({ rows, label }: { rows: { label: ReactNode; value: number; detail?: string }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = rows.reduce((s, r) => s + r.value, 0);
  return (
    <ul className="space-y-3" aria-label={label}>
      {rows.map((r, i) => (
        <li key={i}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span>{r.label}</span>
            <span className="tabular-nums">
              <span className="font-medium">{r.detail ?? r.value}</span>
              {r.detail === undefined && sum > 0 && <span className="text-ink-muted"> · {fmtPct(pct(r.value, sum))}</span>}
            </span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-surface-muted">
            <div className="h-2 rounded-full bg-primary" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Sources({ s }: { s: StatsSummaryDto }) {
  return (
    <Card>
      <CardHeader title="D’où viennent les rendez-vous" description="Qui a pris le rendez-vous." />
      <CardBody>
        <BarList
          label="Origine des rendez-vous"
          rows={[
            { label: 'Application patient', value: s.bookedFromApp },
            { label: 'Secrétariat (au cabinet)', value: s.bookedAtDesk },
            { label: 'Par téléphone', value: s.bookedByPhone },
            { label: 'Venus sans rendez-vous', value: s.walkIns },
          ]}
        />
      </CardBody>
    </Card>
  );
}

function Losses({ s }: { s: StatsSummaryDto }) {
  const lost = s.cancelledByPatient + s.cancelledByPractice + s.noShow;
  return (
    <Card>
      <CardHeader title="Annulations et absences" description={`${lost} rendez-vous non honorés sur ${s.total}.`} />
      <CardBody>
        <BarList
          label="Annulations et absences"
          rows={[
            { label: 'Annulés par le patient', value: s.cancelledByPatient },
            { label: 'Annulés par le cabinet', value: s.cancelledByPractice },
            { label: 'Patients non venus', value: s.noShow },
          ]}
        />
        <p className="mt-4 text-sm text-ink-muted">
          Dont <span className="font-medium text-ink">{s.lateCancellations}</span> annulation{s.lateCancellations > 1 ? 's' : ''} moins de
          24 h avant le rendez-vous.
        </p>
      </CardBody>
    </Card>
  );
}

function Cares({ data }: { data: DoctorStatsDto }) {
  return (
    <Card>
      <CardHeader title="Soins réalisés" description="Les plus fréquents d’abord, avec le revenu estimé de chacun." />
      <CardBody>
        {data.cares.length === 0 ? (
          <p className="text-ink-muted">Aucun soin terminé sur la période.</p>
        ) : (
          <BarList
            label="Soins réalisés"
            rows={data.cares.map((c) => ({
              label: c.label,
              value: c.completed,
              detail: `${c.completed} · ${formatPrice(c.revenueCents)}`,
            }))}
          />
        )}
      </CardBody>
    </Card>
  );
}

function AppAdoption({ data }: { data: DoctorStatsDto }) {
  const { patients, withApp } = data.app;
  const share = pct(withApp, patients);
  const s = data.summary;
  const booked = s.bookedFromApp + s.bookedAtDesk + s.bookedByPhone;
  return (
    <Card>
      <CardHeader title="Application patient" description="Vos patients qui utilisent l’application (leur compte ou celui d’un proche)." />
      <CardBody className="space-y-4">
        <div>
          <p className="text-3xl font-semibold tabular-nums">{fmtPct(share)}</p>
          <p className="text-sm text-ink-muted">
            {withApp} patients sur {patients} suivis
          </p>
          <div
            className="mt-2 h-2 rounded-full bg-surface-muted"
            role="img"
            aria-label={`${withApp} patients sur ${patients} ont l’application`}
          >
            <div className="h-2 rounded-full bg-primary" style={{ width: `${share ?? 0}%` }} />
          </div>
        </div>
        <p className="text-sm text-ink-muted">
          Sur la période, <span className="font-medium text-ink">{fmtPct(pct(s.bookedFromApp, booked))}</span> des rendez-vous ont été pris
          depuis l’application.
        </p>
      </CardBody>
    </Card>
  );
}

// --- Affluence -----------------------------------------------------------------

function BusyHours({ data }: { data: DoctorStatsDto }) {
  if (data.hours.length === 0) {
    return (
      <Card>
        <CardHeader title="Affluence" />
        <CardBody>
          <p className="text-ink-muted">Pas encore de patient reçu sur la période.</p>
        </CardBody>
      </Card>
    );
  }
  const counts = new Map(data.hours.map((h) => [`${h.weekday}-${h.hour}`, h.count]));
  const first = Math.min(...data.hours.map((h) => h.hour));
  const last = Math.max(...data.hours.map((h) => h.hour));
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => data.hours.some((h) => h.weekday === d));
  const max = Math.max(...data.hours.map((h) => h.count));
  return (
    <Card>
      <CardHeader
        title="Affluence"
        description="Patients reçus par jour de la semaine et par heure : plus la case est foncée, plus il y a de monde."
      />
      <CardBody className="overflow-x-auto">
        <table className="border-separate border-spacing-0.5 text-xs tabular-nums">
          <thead>
            <tr>
              <th />
              {hours.map((h) => (
                <th key={h} className="px-1 font-normal text-ink-muted">
                  {h}h
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d}>
                <th className="pe-2 text-start font-normal text-ink-muted">{WEEKDAYS[d - 1]}</th>
                {hours.map((h) => {
                  const n = counts.get(`${d}-${h}`) ?? 0;
                  const strength = n === 0 ? 0 : 15 + Math.round((n / max) * 85);
                  return (
                    <td
                      key={h}
                      title={`${WEEKDAYS[d - 1]} ${h}h : ${n} patient${n > 1 ? 's' : ''}`}
                      className={cn('size-9 rounded text-center', strength > 55 ? 'text-primary-ink' : 'text-ink')}
                      style={{
                        background:
                          n === 0
                            ? 'var(--color-surface-muted)'
                            : `color-mix(in oklab, var(--color-primary) ${strength}%, var(--color-surface))`,
                      }}
                    >
                      {n || ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </CardBody>
    </Card>
  );
}
