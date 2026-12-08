/**
 * Fermetures du cabinet : jours fériés marocains (fermés par défaut, le cabinet peut choisir de
 * travailler) et congés ou absences du médecin. Un jour fermé n'a aucun créneau proposé. Les
 * rendez-vous déjà pris ces jours-là sont listés, à déplacer ou à annuler (le patient est prévenu).
 */
import {
  type AppointmentInClosure,
  type CancelClosedAppointmentsResponse,
  CLOSURE_REASONS,
  type ClosureDto,
  type ClosuresOverviewDto,
  CreateClosureRequest,
  type CreateClosureResponse,
  type DoctorDto,
  formatDayLong,
  formatTime,
  type HolidayDto,
  localDate,
  startOfLocalDay,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Form, SelectField, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, errorMessage, Spinner } from '@/components/ui/feedback';
import { doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { canSee, NAVIGATION } from '@/app/navigation';
import { isStaff, useSession } from '@/features/auth/session';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { closureText } from './text';

const closuresKey = (doctorId: string) => [...keys.doctor(doctorId), 'closures'] as const;

export function ClosuresPage() {
  const { doctor, isLoading } = useDoctorContext();
  const t = useText(closureText);
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title={t.noDoctor} />;
  return <Closures key={doctor.id} doctor={doctor} />;
}

function Closures({ doctor }: { doctor: DoctorDto }) {
  const api = useApi();
  const t = useText(closureText);
  const tc = useText(commonText);
  const overview = useQuery({
    queryKey: closuresKey(doctor.id),
    queryFn: ({ signal }) => api.get<ClosuresOverviewDto>(`/doctors/${doctor.id}/closures`, undefined, signal),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-0.5 text-ink-muted">{t.intro(doctorName(doctor))}</p>
      </div>
      <LeaveCard doctor={doctor} closures={overview.data?.closures} />
      <Card>
        <CardHeader title={t.holidaysTitle} description={t.holidaysHint} />
        <CardBody>
          {overview.isPending ? (
            <Spinner />
          ) : overview.isError ? (
            <Alert tone="danger" title={tc.loadFailed}>
              {errorMessage(overview.error)}
            </Alert>
          ) : (
            <ul className="divide-y divide-border">
              {overview.data.holidays.map((h) => (
                <HolidayRow key={h.date} doctor={doctor} holiday={h} />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

/** Date du cabinet (AAAA-MM-JJ) en toutes lettres : « mardi 30 juillet 2030 ». */
const dayLong = (date: string, tz: string) => formatDayLong(startOfLocalDay(date, tz), tz);

function LeaveCard({ doctor, closures }: { doctor: DoctorDto; closures: ClosureDto[] | undefined }) {
  const api = useApi();
  const qc = useQueryClient();
  const t = useText(closureText);
  const tz = doctor.timezone;
  const today = localDate(new Date(), tz);
  const [created, setCreated] = useState<CreateClosureResponse | null>(null);
  const [removed, setRemoved] = useState<ClosureDto | null>(null);
  const session = useSession();
  const slotsPage = NAVIGATION.find((i) => i.path === '/creneaux');
  const canOpenSlots = Boolean(session.data && isStaff(session.data) && slotsPage && canSee(slotsPage, session.data));
  const form = useZodForm(CreateClosureRequest, { defaultValues: { from: today, to: today, reason: 'leave', note: '' } });
  const remove = useMutation({
    mutationFn: (closure: ClosureDto) => api.delete(`/doctors/${doctor.id}/closures/${closure.id}`),
    onSuccess: async (_, closure) => {
      setCreated(null);
      setRemoved(closure);
      await qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) });
    },
  });

  return (
    <Card>
      <CardHeader title={t.leaveTitle} description={t.leaveHint} />
      <CardBody className="space-y-5">
        <Form
          form={form}
          onSubmit={async (values) => {
            setRemoved(null);
            const result = await api.post<CreateClosureResponse>(`/doctors/${doctor.id}/closures`, values);
            setCreated(result);
            form.reset({ from: today, to: today, reason: 'leave', note: '' });
            await qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="from" label={t.from} type="date" required />
            <TextField name="to" label={t.to} type="date" required />
          </div>
          <SelectField name="reason" label={t.reason} options={CLOSURE_REASONS.map((r) => ({ value: r, label: t.reasons[r] }))} required />
          <TextareaField name="note" label={t.note} hint={t.noteHint} maxLength={200} rows={2} />
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t.create}
          </Button>
        </Form>

        {created && (
          <Alert tone="success" title={t.created(dayLong(created.closure.from, tz), dayLong(created.closure.to, tz))}>
            {t.removedSlots(created.removedSlots)}
          </Alert>
        )}
        {removed && (
          <Alert tone="info" title={t.removed(t.period(dayLong(removed.from, tz), dayLong(removed.to, tz)).toLowerCase())}>
            <p>{t.removedNext}</p>
            {canOpenSlots && (
              <Link
                to={`/creneaux?du=${removed.from}&au=${removed.to}`}
                className="mt-2 inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-ink no-underline hover:bg-primary-hover"
              >
                {t.openSlots}
              </Link>
            )}
          </Alert>
        )}
        {remove.isError && <Alert tone="danger">{errorMessage(remove.error)}</Alert>}

        {closures === undefined ? null : closures.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.noLeave}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {closures.map((c) => (
              <li key={c.id} className="space-y-2 px-3 py-3">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{t.period(dayLong(c.from, tz), dayLong(c.to, tz))}</p>
                    <p className="text-sm text-ink-muted">
                      {t.reasons[c.reason]}
                      {c.note ? ` · ${c.note}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={remove.isPending && remove.variables?.id === c.id}
                    onClick={() => remove.mutate(c)}
                  >
                    {t.removeClosure}
                  </Button>
                </div>
                <p className="text-xs text-ink-muted">{t.removeHint}</p>
                <TakenAppointments doctor={doctor} from={c.from} to={c.to} appointments={c.appointments} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function HolidayRow({ doctor, holiday: h }: { doctor: DoctorDto; holiday: HolidayDto }) {
  const api = useApi();
  const qc = useQueryClient();
  const t = useText(closureText);
  const toggle = useMutation({
    mutationFn: (open: boolean) => api.put<{ removedSlots: number }>(`/doctors/${doctor.id}/holidays/${h.date}`, { open }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) }),
  });
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t.holidays[h.key]}</p>
          <p className="text-sm text-ink-muted">{dayLong(h.date, doctor.timezone)}</p>
        </div>
        {h.estimated && <Badge tone="warning">{t.estimated}</Badge>}
        <Badge tone={h.open ? 'success' : 'neutral'}>{h.open ? t.open : t.closed}</Badge>
        <Button variant="secondary" size="sm" loading={toggle.isPending} onClick={() => toggle.mutate(!h.open)}>
          {h.open ? t.closeThatDay : t.workThatDay}
        </Button>
      </div>
      {h.open && <p className="text-xs text-ink-muted">{t.openedHint}</p>}
      {toggle.isError && <Alert tone="danger">{errorMessage(toggle.error)}</Alert>}
      <TakenAppointments doctor={doctor} from={h.date} to={h.date} appointments={h.appointments} />
    </li>
  );
}

/** Rendez-vous pris un jour fermé : listés, puis annulés sur confirmation (excuses au patient). */
function TakenAppointments({
  doctor,
  from,
  to,
  appointments,
}: {
  doctor: DoctorDto;
  from: string;
  to: string;
  appointments: AppointmentInClosure[];
}) {
  const api = useApi();
  const qc = useQueryClient();
  const t = useText(closureText);
  const tc = useText(commonText);
  const [confirming, setConfirming] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api.post<CancelClosedAppointmentsResponse>(`/doctors/${doctor.id}/closures/cancel-appointments`, { from, to }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) }),
  });
  const tz = doctor.timezone;

  if (cancel.data) return <Alert tone="success" title={t.cancelled(cancel.data.cancelled)} />;
  if (appointments.length === 0) return null;
  const n = appointments.length;
  return (
    <Alert tone="warning" title={t.appointmentsTaken(n)}>
      <ul className="my-2 space-y-1" aria-label={t.appointmentsLabel}>
        {appointments.map((a) => (
          <li key={a.appointmentId} className="text-ink">
            {a.patientFirstName} {a.patientLastName} · {tc.at(formatDayLong(a.startsAt, tz), formatTime(a.startsAt, tz))}
          </li>
        ))}
      </ul>
      {confirming ? (
        <div className="space-y-2">
          <p>{t.cancelConfirm(n)}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" size="sm" loading={cancel.isPending} onClick={() => cancel.mutate()}>
              {t.cancelYes}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              {tc.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
          {t.cancelAll(n)}
        </Button>
      )}
      {cancel.isError && <p className="mt-2 text-danger">{errorMessage(cancel.error)}</p>}
    </Alert>
  );
}
