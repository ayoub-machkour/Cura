import { type DoctorDto, GenerateSlotsRequest, type GenerateSlotsResponse, LIMITS } from '@cura/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useController, useFormContext } from 'react-hook-form';
import { CheckboxField, Form, NumberField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, Spinner } from '@/components/ui/feedback';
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
  const [result, setResult] = useState<{ created: number; from: string; to: string } | null>(null);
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
    },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-0.5 text-ink-muted">{t.intro(doctorName(doctor))}</p>
      </div>

      {result && (
        <Alert tone="success" title={t.created(result.created)}>
          {t.createdRange(result.from.split('-').reverse().join('/'), result.to.split('-').reverse().join('/'))}
        </Alert>
      )}

      <Card>
        <CardHeader title={t.newRange} description={t.rangeHint(doctor.timezone)} />
        <CardBody>
          <Form
            form={form}
            onSubmit={async (values) => {
              setResult(null);
              const { created } = await generate.mutateAsync(values);
              setResult({ created, from: values.from, to: values.to });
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
    </div>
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
