import {
  type DoctorDto,
  formatDateShort,
  formatTime,
  GenerateSlotsRequest,
  type GenerateSlotsResponse,
  LIMITS,
  MAX_TIME_RANGES,
  type SlotSummaryDto,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useEffect, useState } from 'react';
import { useController, useFieldArray, useFormContext } from 'react-hook-form';
import { CheckboxField, Form, NumberField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, errorMessage, Spinner } from '@/components/ui/feedback';
import { doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { addDays, localDate } from '@cura/shared';
import { keys } from '@/lib/query-keys';
import { useText } from '@/i18n';
import { slotText } from './text';

export function SlotsPage() {
  const { doctor, isLoading } = useDoctorContext();
  const t = useText(slotText);
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title={t.noDoctor} />;
  // `key` : changer de médecin repart d'un formulaire vierge.
  return <SlotGenerator key={doctor.id} doctor={doctor} />;
}

/**
 * Horaires d'une période, dans le fuseau du médecin. Ils REMPLACENT ceux qui existaient : on
 * montre d'abord le résultat (aperçu calculé par l'API, rien d'enregistré), puis on confirme.
 * Les créneaux qui portent un rendez-vous ne sont jamais supprimés : ils sont listés s'ils sortent
 * des nouveaux horaires.
 */
function SlotGenerator({ doctor }: { doctor: DoctorDto }) {
  const api = useApi();
  const qc = useQueryClient();
  const t = useText(slotText);
  const tz = doctor.timezone;
  const today = localDate(new Date(), tz);
  const [preview, setPreview] = useState<{ values: GenerateSlotsRequest; outcome: GenerateSlotsResponse } | null>(null);
  const [result, setResult] = useState<GenerateSlotsResponse | null>(null);
  const [remembered] = useState(() => loadRange(doctor.id));
  const generate = useMutation({
    mutationFn: (body: GenerateSlotsRequest) => api.post<GenerateSlotsResponse>(`/doctors/${doctor.id}/slots/generate`, body),
  });
  const form = useZodForm(GenerateSlotsRequest, {
    defaultValues: {
      from: today,
      to: addDays(today, 27),
      weekdays: [1, 2, 3, 4, 5],
      ranges: [
        { start: '09:00', end: '12:00' },
        { start: '14:00', end: '18:00' },
      ],
      slotMinutes: 20,
      onlineBookable: true,
      // Les derniers horaires utilisés sur ce poste (jours, plages, durée), pas les dates.
      ...remembered,
    },
  });
  // Toute modification du formulaire rend l'aperçu caduc.
  useEffect(() => {
    const sub = form.watch(() => setPreview(null));
    return () => sub.unsubscribe();
  }, [form]);

  const apply = async () => {
    if (!preview) return;
    const outcome = await generate.mutateAsync({ ...preview.values, dryRun: false });
    saveRange(doctor.id, preview.values);
    setPreview(null);
    setResult(outcome);
    await qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-0.5 text-ink-muted">{t.intro(doctorName(doctor))}</p>
      </div>

      {result && (
        <Alert tone="success" title={t.applied}>
          <Outcome outcome={result} timezone={tz} />
        </Alert>
      )}

      <Card>
        <CardHeader title={t.newRange} description={t.rangeHint(tz)} />
        <CardBody>
          {remembered && <p className="mb-3 text-xs text-ink-muted">{t.remembered}</p>}
          <Form
            form={form}
            onSubmit={async (values) => {
              setResult(null);
              const outcome = await generate.mutateAsync({ ...values, dryRun: true });
              setPreview({ values, outcome });
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="from" label={t.from} type="date" required />
              <TextField name="to" label={t.to} type="date" hint={t.maxDays(LIMITS.slotGenerationMaxDays)} required />
            </div>
            <WeekdaysField />
            <RangesField />
            <div className="grid gap-4 sm:grid-cols-3">
              <NumberField
                name="slotMinutes"
                label={t.slotMinutes}
                min={LIMITS.slotDurationMinutes.min}
                max={LIMITS.slotDurationMinutes.max}
                required
              />
            </div>
            <CheckboxField name="onlineBookable" label={t.online} hint={t.onlineHint} />
            <p className="text-xs text-ink-muted">{t.replaceRule}</p>
            {!preview && (
              <div className="flex justify-end">
                <Button type="submit" loading={form.formState.isSubmitting}>
                  {t.previewButton}
                </Button>
              </div>
            )}
          </Form>

          {preview && (
            <div className="mt-4 space-y-3 rounded-md border border-warning bg-warning-soft p-4" role="region" aria-label={t.previewTitle}>
              <p className="font-semibold">{t.previewTitle}</p>
              <Outcome outcome={preview.outcome} timezone={tz} />
              {generate.isError && <Alert tone="danger">{errorMessage(generate.error)}</Alert>}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => setPreview(null)}>
                  {t.edit}
                </Button>
                <Button onClick={() => void apply()} loading={generate.isPending}>
                  {t.confirm}
                </Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      <Overview doctor={doctor} from={today} newDays={new Set(result?.createdDays ?? [])} />
    </div>
  );
}

/** Ce que les horaires changent (aperçu) ou ont changé (après confirmation). */
function Outcome({ outcome, timezone }: { outcome: GenerateSlotsResponse; timezone: string }) {
  const t = useText(slotText);
  const nothing = outcome.created === 0 && outcome.removed === 0;
  return (
    <div className="space-y-1 text-sm">
      {nothing ? (
        <p>{t.noChange(outcome.unchanged)}</p>
      ) : (
        <ul className="list-inside list-disc">
          <li>{t.willCreate(outcome.created, outcome.dryRun)}</li>
          <li>{t.willRemove(outcome.removed, outcome.dryRun)}</li>
          <li>{t.unchanged(outcome.unchanged)}</li>
        </ul>
      )}
      {outcome.createdDays.length > 0 && !outcome.dryRun && <p>{t.createdOn(outcome.createdDays.map(dayMonthYear).join(', '))}</p>}
      {outcome.skipped > 0 && <p>{t.skipped(outcome.skipped)}</p>}
      {outcome.outsideCount > 0 && (
        <div className="pt-1">
          <p className="font-medium text-danger">{t.outside(outcome.outsideCount)}</p>
          <ul className="mt-1 space-y-0.5">
            {outcome.outside.map((a) => (
              <li key={a.appointmentId}>
                {formatDateShort(a.startsAt, timezone)} {formatTime(a.startsAt, timezone)} · {a.patientFirstName} {a.patientLastName}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Plages de la journée : le matin, l'après-midi… (pause déjeuner = deux plages). */
function RangesField() {
  const t = useText(slotText);
  const { control, getValues } = useFormContext<GenerateSlotsRequest>();
  const ranges = useFieldArray({ control, name: 'ranges' });
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium">{t.ranges}</legend>
      <p className="text-xs text-ink-muted">{t.rangesHint}</p>
      {/* Une plage par bloc ; les blocs se placent côte à côte et passent à la ligne seulement si la place manque. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3">
        {ranges.fields.map((field, i) => (
          <fieldset key={field.id} className="relative rounded-md border border-border p-3 pt-2">
            {/* Titre unique du bloc (lu aussi par les lecteurs d'écran). */}
            <legend className="float-left mb-2 flex min-h-8 items-center text-sm font-medium">{t.rangeTitle(i + 1)}</legend>
            {/* Retire la plage du FORMULAIRE seulement : rien n'est enregistré avant « Appliquer ces horaires ». */}
            {ranges.fields.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                className="absolute end-2 top-2"
                onClick={() => ranges.remove(i)}
                aria-label={t.removeRange(i + 1)}
                title={t.removeHint}
              >
                {t.remove}
              </Button>
            )}
            <div className="clear-both grid grid-cols-2 items-start gap-3">
              <TextField name={`ranges.${i}.start`} label={t.rangeStart} type="time" step={300} required />
              <TextField name={`ranges.${i}.end`} label={t.rangeEnd} type="time" step={300} required />
            </div>
          </fieldset>
        ))}
      </div>
      {ranges.fields.length < MAX_TIME_RANGES && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            // Plage suivante proposée juste après la dernière, sur deux heures (dans la journée).
            const start = getValues('ranges').at(-1)?.end ?? '14:00';
            const startMin = Math.min(toMin(start), 22 * 60);
            ranges.append({ start: fromMin(startMin), end: fromMin(Math.min(startMin + 120, 23 * 60 + 55)) });
          }}
        >
          {t.addRange}
        </Button>
      )}
    </fieldset>
  );
}

const dayMonthYear = (iso: string) => iso.split('-').reverse().join('/');
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Horaires mémorisés sur ce poste (aucune donnée de patient) : jours, plages, durée, réservable en ligne. */
type RememberedRange = Pick<GenerateSlotsRequest, 'weekdays' | 'ranges' | 'slotMinutes' | 'onlineBookable'>;
const storageKey = (doctorId: string) => `cura.slots.schedule.${doctorId}`;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function loadRange(doctorId: string): RememberedRange | null {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(doctorId)) ?? 'null') as Partial<RememberedRange> | null;
    if (
      !v ||
      !Array.isArray(v.weekdays) ||
      v.weekdays.length === 0 ||
      !v.weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) ||
      !Array.isArray(v.ranges) ||
      v.ranges.length === 0 ||
      v.ranges.length > MAX_TIME_RANGES ||
      !v.ranges.every((r) => typeof r?.start === 'string' && TIME.test(r.start) && typeof r.end === 'string' && TIME.test(r.end)) ||
      typeof v.slotMinutes !== 'number' ||
      v.slotMinutes < LIMITS.slotDurationMinutes.min ||
      v.slotMinutes > LIMITS.slotDurationMinutes.max ||
      typeof v.onlineBookable !== 'boolean'
    ) {
      return null;
    }
    return {
      weekdays: v.weekdays,
      ranges: v.ranges.map((r) => ({ start: r.start, end: r.end })),
      slotMinutes: v.slotMinutes,
      onlineBookable: v.onlineBookable,
    };
  } catch {
    return null;
  }
}

function saveRange(doctorId: string, v: GenerateSlotsRequest) {
  try {
    const range: RememberedRange = { weekdays: v.weekdays, ranges: v.ranges, slotMinutes: v.slotMinutes, onlineBookable: v.onlineBookable };
    localStorage.setItem(storageKey(doctorId), JSON.stringify(range));
  } catch {
    // Stockage indisponible (navigation privée) : on garde simplement les valeurs par défaut.
  }
}

const OVERVIEW_WEEKS = 4;

type DaySummary = SlotSummaryDto['days'][number];
/** Jour ISO de la semaine : 1 = lundi … 7 = dimanche. */
const isoWeekday = (date: string) => ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const rangesLabel = (ranges: DaySummary['ranges']) => ranges.map((r) => `${r.start}\u2013${r.end}`).join(' \u00b7 ');

/** « Lun–Ven », « Lun, Mer, Ven », « Lun–Mer, Ven » : jours qui se suivent regroupés. */
function daysLabel(days: number[], names: readonly string[]): string {
  const runs: number[][] = [];
  for (const d of days) {
    const run = runs.at(-1);
    if (run && run.at(-1) === d - 1) run.push(d);
    else runs.push([d]);
  }
  return runs
    .map((r) => (r.length >= 3 ? `${names[r[0]! - 1]}\u2013${names[r.at(-1)! - 1]}` : r.map((d) => names[d - 1]).join(', ')))
    .join(', ');
}

/**
 * Une semaine résumée : les horaires les plus fréquents, puis seulement ce qui s'en écarte
 * (un jour aux horaires différents, un rendez-vous gardé hors des plages) et les jours fermés.
 */
function summarizeWeek(dates: string[], byDate: Map<string, DaySummary>) {
  const open = dates.flatMap((date) => {
    const d = byDate.get(date);
    return d ? [{ date, day: d, key: rangesLabel(d.ranges) }] : [];
  });
  const counts = new Map<string, number>();
  for (const o of open) counts.set(o.key, (counts.get(o.key) ?? 0) + 1);
  const usual = [...counts].reduce<[string, number] | null>((best, c) => (!best || c[1] > best[1] ? c : best), null)?.[0];
  return {
    usual: usual === undefined ? null : { days: open.filter((o) => o.key === usual).map((o) => isoWeekday(o.date)), ranges: usual },
    exceptions: open.filter((o) => o.key !== usual).map((o) => ({ date: o.date, ranges: o.key })),
    closed: dates.filter((date) => !byDate.has(date)).map(isoWeekday),
    booked: open.reduce((n, o) => n + o.day.booked, 0),
  };
}

/**
 * Horaires déjà ouverts, une ligne par semaine : on vérifie d'un coup d'œil le résultat
 * (pause déjeuner, jours fermés, exceptions) ; le détail des rendez-vous est dans l'Agenda.
 */
function Overview({ doctor, from, newDays }: { doctor: DoctorDto; from: string; newDays: Set<string> }) {
  const api = useApi();
  const t = useText(slotText);
  const monday = addDays(from, 1 - isoWeekday(from));
  const to = addDays(monday, OVERVIEW_WEEKS * 7 - 1);
  const summary = useQuery({
    queryKey: keys.slotSummary(doctor.id, from, to),
    queryFn: ({ signal }) => api.get<SlotSummaryDto>(`/doctors/${doctor.id}/slots/summary`, { from, to }, signal),
  });
  const byDate = new Map(summary.data?.days.map((d) => [d.date, d]));
  const weeks = Array.from({ length: OVERVIEW_WEEKS }, (_, w) => {
    const start = addDays(monday, w * 7);
    // Les jours déjà passés de la semaine en cours ne comptent pas.
    const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d >= from);
    return { start, dates, ...summarizeWeek(dates, byDate), isNew: dates.some((d) => newDays.has(d)) };
  });
  const short = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  return (
    <Card>
      <CardHeader
        title={t.overview}
        description={
          <>
            {t.overviewHint(OVERVIEW_WEEKS)}{' '}
            <Link to="/agenda" className="text-primary hover:underline">
              {t.toAgenda}
            </Link>
          </>
        }
      />
      <CardBody>
        {summary.isPending ? (
          <Spinner />
        ) : summary.isError ? (
          <Alert tone="danger">{errorMessage(summary.error)}</Alert>
        ) : (
          <ul aria-label={t.overview} className="space-y-2">
            {weeks.map((w) => (
              <li
                key={w.start}
                className={cn('rounded-md border px-3 py-2 text-sm', w.isNew ? 'border-success bg-success-soft' : 'border-border')}
              >
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium">{t.weekOf(short(w.start))}</span>
                  {w.usual ? (
                    <span>
                      {daysLabel(w.usual.days, t.weekdays)} :{' '}
                      <bdi dir="ltr" className="tabular-nums">
                        {w.usual.ranges}
                      </bdi>
                    </span>
                  ) : (
                    <span className="text-ink-subtle">{t.closed}</span>
                  )}
                  {w.booked > 0 && <span className="text-ink-muted">{t.booked(w.booked)}</span>}
                  {w.isNew && <span className="text-xs font-semibold text-success">{t.isNew}</span>}
                </div>
                {(w.exceptions.length > 0 || (w.usual && w.closed.length > 0)) && (
                  <ul className="mt-1 space-y-0.5 text-xs text-ink-muted">
                    {w.exceptions.map((e) => (
                      <li key={e.date}>
                        {t.weekdays[isoWeekday(e.date) - 1]} {short(e.date)} :{' '}
                        <bdi dir="ltr" className="tabular-nums">
                          {e.ranges}
                        </bdi>
                      </li>
                    ))}
                    {w.usual && w.closed.length > 0 && <li>{t.closedDays(daysLabel(w.closed, t.weekdays))}</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

/** Jours de la semaine (ISO : 1 = lundi … 7 = dimanche). */
function WeekdaysField() {
  const { control } = useFormContext();
  const t = useText(slotText);
  const { field, fieldState } = useController({ name: 'weekdays', control });
  const selected = new Set(field.value as number[]);
  const toggle = (day: number) => {
    const next = new Set(selected);
    if (next.has(day)) next.delete(day);
    else next.add(day);
    field.onChange([...next].sort());
  };
  return (
    <fieldset className="space-y-1.5">
      <legend className="font-medium">{t.days}</legend>
      <div className="flex flex-wrap gap-2">
        {t.weekdays.map((label, i) => {
          const day = i + 1;
          return (
            <button
              key={day}
              type="button"
              aria-pressed={selected.has(day)}
              onClick={() => toggle(day)}
              className={cn(
                'h-9 min-w-12 cursor-pointer rounded-md border px-2 font-medium transition-colors',
                selected.has(day)
                  ? 'border-primary bg-primary-soft text-primary'
                  : 'border-border-strong text-ink-muted hover:bg-surface-muted',
              )}
            >
              {label}
            </button>
          );
        })}
      </div>
      {fieldState.error && <p className="text-xs text-danger">{t.atLeastOneDay}</p>}
    </fieldset>
  );
}
