/**
 * Liste d'attente d'un médecin, sur la file d'attente : qui sera prévenu, dans quel ordre, et la place
 * proposée en ce moment. Le cabinet inscrit un patient ou retire une inscription.
 */
import {
  addDays,
  CreateWaitlistEntryRequest,
  type DoctorDto,
  formatDateShort,
  formatTime,
  localDate,
  type PatientDto,
  WAITLIST_PERIODS,
  type WaitlistEntryDto,
  type WaitlistListDto,
} from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, ListPlus, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { Form, SelectField, TextField, useZodForm } from '@/components/form/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/feedback';
import { doctorName } from '@/features/doctors/doctor-context';
import { PatientIdentity, PatientPicker } from '@/features/patients/PatientPicker';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { waitlistText } from './text';

/** Sous la clé du médecin : une mise à jour en direct (annulation) la recharge aussi. */
export const waitlistKey = (doctorId: string) => [...keys.doctor(doctorId), 'waitlist'] as const;

export function useWaitlist(doctorId: string) {
  const api = useApi();
  return useQuery({
    queryKey: waitlistKey(doctorId),
    queryFn: ({ signal }) => api.get<WaitlistListDto>('/waitlist', { doctorId }, signal),
    select: (r) => r.data,
    refetchInterval: 60_000,
  });
}

/** « 21/06 » ou « 21/06 au 25/06 », dans la langue d'affichage. */
const day = (iso: string) => formatDateShort(`${iso}T12:00:00Z`, 'UTC').slice(0, 5);

export function WaitlistCard({ doctor, canEdit }: { doctor: DoctorDto; canEdit: boolean }) {
  const t = useText(waitlistText);
  const list = useWaitlist(doctor.id);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<WaitlistEntryDto | null>(null);
  const entries = list.data ?? [];
  return (
    <Card>
      <CardHeader
        title={t.title(entries.length)}
        description={t.description}
        actions={
          canEdit && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <ListPlus className="size-4" aria-hidden />
              {t.add}
            </Button>
          )
        }
      />
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : entries.length === 0 ? (
        <p className="px-5 py-4 text-ink-muted">{t.empty}</p>
      ) : (
        <ol className="divide-y divide-border" aria-label={t.title(entries.length)}>
          {entries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-5 py-3" aria-label={`${e.patientFirstName} ${e.patientLastName}`}>
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold tabular-nums">
                {e.position}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-medium">
                    {e.patientFirstName} {e.patientLastName}
                  </p>
                  <Badge tone="neutral">{t.periods[e.dayPeriod]}</Badge>
                  {e.addedByPatient && (
                    <Badge tone="info" title={t.byPatient}>
                      <Smartphone className="size-3" aria-hidden />
                      {t.byPatient}
                    </Badge>
                  )}
                </div>
                <p className="truncate text-xs text-ink-muted">{t.range(day(e.fromDate), day(e.toDate))}</p>
                {e.offer && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-warning">
                    <BellRing className="size-3" aria-hidden />
                    {t.offered(
                      `${day(localDate(new Date(e.offer.startsAt), doctor.timezone))} ${formatTime(e.offer.startsAt, doctor.timezone)}`,
                      formatTime(e.offer.expiresAt, doctor.timezone),
                    )}
                  </p>
                )}
              </div>
              {canEdit && (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(e)}>
                  {t.remove}
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      <AddDialog doctor={doctor} open={adding} onOpenChange={setAdding} />
      <RemoveDialog doctor={doctor} entry={removing} onClose={() => setRemoving(null)} />
    </Card>
  );
}

function AddDialog({ doctor, open, onOpenChange }: { doctor: DoctorDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useText(waitlistText);
  const [patient, setPatient] = useState<PatientDto | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setPatient(null);
        onOpenChange(o);
      }}
      title={t.addTitle}
      description={t.addDescription(doctorName(doctor))}
    >
      {patient ? (
        <AddForm
          doctor={doctor}
          patient={patient}
          onChangePatient={() => setPatient(null)}
          onDone={() => {
            setPatient(null);
            onOpenChange(false);
          }}
        />
      ) : (
        <PatientPicker onSelect={setPatient} />
      )}
    </Dialog>
  );
}

function AddForm({
  doctor,
  patient,
  onChangePatient,
  onDone,
}: {
  doctor: DoctorDto;
  patient: PatientDto;
  onChangePatient: () => void;
  onDone: () => void;
}) {
  const t = useText(waitlistText);
  const tc = useText(commonText);
  const api = useApi();
  const qc = useQueryClient();
  const today = localDate(new Date(), doctor.timezone);
  const form = useZodForm(CreateWaitlistEntryRequest, {
    defaultValues: { doctorId: doctor.id, patientId: patient.id, fromDate: today, toDate: addDays(today, 14), dayPeriod: 'any' },
  });
  const add = useMutation({
    mutationFn: (body: CreateWaitlistEntryRequest) => api.post('/waitlist', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: waitlistKey(doctor.id) }),
  });
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await add.mutateAsync(values);
        onDone();
      }}
    >
      <div className="flex items-center justify-between gap-3 rounded-md bg-surface-muted px-3 py-2">
        <PatientIdentity patient={patient} />
        <Button variant="ghost" size="sm" onClick={onChangePatient}>
          {tc.change}
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField name="fromDate" type="date" label={t.from} min={today} required />
        <TextField name="toDate" type="date" label={t.to} min={today} required />
      </div>
      <SelectField name="dayPeriod" label={t.period} options={WAITLIST_PERIODS.map((p) => ({ value: p, label: t.periods[p] }))} />
      <p className="text-sm text-ink-muted">{t.noApp}</p>
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>
          {t.submit}
        </Button>
      </div>
    </Form>
  );
}

function RemoveDialog({ doctor, entry, onClose }: { doctor: DoctorDto; entry: WaitlistEntryDto | null; onClose: () => void }) {
  const t = useText(waitlistText);
  const tc = useText(commonText);
  const api = useApi();
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/waitlist/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.doctor(doctor.id) }),
  });
  return (
    <Dialog
      open={entry !== null}
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title={entry ? t.removeConfirm(`${entry.patientFirstName} ${entry.patientLastName}`) : ''}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tc.cancel}
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={async () => {
              if (!entry) return;
              await remove.mutateAsync(entry.id);
              onClose();
            }}
          >
            {t.remove}
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}
