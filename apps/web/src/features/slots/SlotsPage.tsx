import { type DoctorDto, GenerateSlotsRequest, type GenerateSlotsResponse, LIMITS, type SlotSummaryDto } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useState } from 'react';
import { useController, useFormContext } from 'react-hook-form';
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
 * Ouverture des créneaux d'une période, dans le fuseau du médecin. Idempotent côté API :
 * relancer la même plage ne crée aucun doublon. Une plage par envoi (ex. matin, puis après-midi).
 */
function SlotGenerator({ doctor }: { doctor: DoctorDto }) {
  const api = useApi();
  const qc = useQueryClient();
  const t = useText(slotText);
  const today = localDate(new Date(), doctor.timezone);
  const [result, setResult] = useState<GenerateSlotsResponse | null>(null);
  const remembered = loadRange(doctor.id);
  const generate = useMutation({
    mutationFn: (body: GenerateSlotsRequest) => api.post<GenerateSlotsResponse>(`/doctors/${doctor.id}/slots/generate`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) }),
  });
  const form = useZodForm(GenerateSlotsRequest, {
    defaultValues: {
      from: today,
      to: addDays(today, 27),
      weekdays: [1, 2, 3, 4, 5],
      dayStart: '09:00',
      dayEnd: '12:00',
      slotMinutes: 20,
      onlineBookable: true,
      // La dernière plage utilisée sur ce poste (jours, heures, durée), pas les dates.
      ...remembered,
    },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-0.5 text-ink-muted">{t.intro(doctorName(doctor))}</p>
      </div>

      {result && (
        <Alert tone={result.created > 0 ? 'success' : 'info'} title={result.created > 0 ? t.created(result.created) : t.nothingNew}>
          {result.createdDays.length > 0 && <p>{t.createdOn(result.createdDays.map(dayMonthYear).join(', '))}</p>}
          {result.alreadyOpen > 0 && <p>{t.alreadyOpen(result.alreadyOpen)}</p>}
        </Alert>
      )}

      <Card>
        <CardHeader title={t.newRange} description={t.rangeHint(doctor.timezone)} />
        <CardBody>
          {remembered && <p className="mb-3 text-xs text-ink-muted">{t.remembered}</p>}
          <Form
            form={form}
            onSubmit={async (values) => {
              setResult(null);
              setResult(await generate.mutateAsync(values));
              saveRange(doctor.id, values);
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="from" label={t.from} type="date" required />
              <TextField name="to" label={t.to} type="date" hint={t.maxDays(LIMITS.slotGenerationMaxDays)} required />
            </div>
            <WeekdaysField />
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField name="dayStart" label={t.dayStart} type="time" step={300} required />
              <TextField name="dayEnd" label={t.dayEnd} type="time" step={300} required />
              <NumberField
                name="slotMinutes"
                label={t.slotMinutes}
                min={LIMITS.slotDurationMinutes.min}
                max={LIMITS.slotDurationMinutes.max}
                required
              />
            </div>
            <CheckboxField name="onlineBookable" label={t.online} hint={t.onlineHint} />
            <div className="flex justify-end">
              <Button type="submit" loading={form.formState.isSubmitting}>
                {t.create}
              </Button>
            </div>
          </Form>
        </CardBody>
      </Card>

      <Overview doctor={doctor} from={today} newDays={new Set(result?.createdDays ?? [])} />
    </div>
  );
}

const dayMonthYear = (iso: string) => iso.split('-').reverse().join('/');

/** Plage mémorisée sur ce poste (aucune donnée de patient) : jours, heures, durée, réservable en ligne. */
type RememberedRange = Pick<GenerateSlotsRequest, 'weekdays' | 'dayStart' | 'dayEnd' | 'slotMinutes' | 'onlineBookable'>;
const storageKey = (doctorId: string) => `cura.slots.range.${doctorId}`;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function loadRange(doctorId: string): RememberedRange | null {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(doctorId)) ?? 'null') as Partial<RememberedRange> | null;
    if (
      !v ||
      !Array.isArray(v.weekdays) ||
      v.weekdays.length === 0 ||
      !v.weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) ||
      typeof v.dayStart !== 'string' ||
      !TIME.test(v.dayStart) ||
      typeof v.dayEnd !== 'string' ||
      !TIME.test(v.dayEnd) ||
      typeof v.slotMinutes !== 'number' ||
      v.slotMinutes < LIMITS.slotDurationMinutes.min ||
      v.slotMinutes > LIMITS.slotDurationMinutes.max ||
      typeof v.onlineBookable !== 'boolean'
    ) {
      return null;
    }
    return { weekdays: v.weekdays, dayStart: v.dayStart, dayEnd: v.dayEnd, slotMinutes: v.slotMinutes, onlineBookable: v.onlineBookable };
  } catch {
    return null;
  }
}

function saveRange(doctorId: string, v: GenerateSlotsRequest) {
  try {
    const range: RememberedRange = {
      weekdays: v.weekdays,
      dayStart: v.dayStart,
      dayEnd: v.dayEnd,
      slotMinutes: v.slotMinutes,
      onlineBookable: v.onlineBookable,
    };
    localStorage.setItem(storageKey(doctorId), JSON.stringify(range));
  } catch {
    // Stockage indisponible (navigation privée) : on garde simplement les valeurs par défaut.
  }
}

const OVERVIEW_WEEKS = 4;

/** Créneaux déjà ouverts, jour par jour : on voit tout de suite ce qu'une plage a ajouté. */
function Overview({ doctor, from, newDays }: { doctor: DoctorDto; from: string; newDays: Set<string> }) {
  const api = useApi();
  const t = useText(slotText);
  const to = addDays(from, OVERVIEW_WEEKS * 7 - 1);
  const summary = useQuery({
    queryKey: keys.slotSummary(doctor.id, from, to),
    queryFn: ({ signal }) => api.get<SlotSummaryDto>(`/doctors/${doctor.id}/slots/summary`, { from, to }, signal),
  });
  const byDate = new Map(summary.data?.days.map((d) => [d.date, d]));
  const days = Array.from({ length: OVERVIEW_WEEKS * 7 }, (_, i) => addDays(from, i));
  return (
    <Card>
      <CardHeader
        title={t.overview}
        description={
          <>
            {t.overviewHint(OVERVIEW_WEEKS)}{' '}
            <Link to="/agenda" className="text-primary hover:underline">
              Agenda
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
          <ul aria-label={t.overview} className="grid gap-1.5 sm:grid-cols-2">
            {days.map((date) => {
              const d = byDate.get(date);
              const weekday = t.weekdays[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];
              return (
                <li
                  key={date}
                  className={cn(
                    'flex items-center gap-3 rounded-md border px-3 py-1.5 text-sm',
                    newDays.has(date) ? 'border-success bg-success-soft' : 'border-border',
                    !d && 'text-ink-subtle',
                  )}
                >
                  <span className="w-24 shrink-0 font-medium">
                    {weekday} {date.slice(8, 10)}/{date.slice(5, 7)}
                  </span>
                  {d ? (
                    <span className="min-w-0 flex-1">
                      <bdi dir="ltr" className="tabular-nums">
                        {d.firstStart} → {d.lastEnd}
                      </bdi>
                      <span className="block text-xs text-ink-muted">{t.daySlots(d.slots, d.booked)}</span>
                    </span>
                  ) : (
                    <span className="flex-1">{t.closed}</span>
                  )}
                  {newDays.has(date) && <span className="text-xs font-semibold text-success">{t.isNew}</span>}
                </li>
              );
            })}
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
