import type { DoctorDto, QueueDto, QueueEntryDto } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { Clock, DoorOpen, Stethoscope, UserPlus } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { Alert } from '@/components/ui/alert';
import { useCurrentUser } from '@/features/auth/session';
import { canDo, useAppointmentTypeMap, useCancelAppointment, useVisitTransition, type VisitAction } from '@/features/appointments/api';
import { STATUS } from '@/features/appointments/status';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { ScheduleDialog, type ScheduleTarget } from '@/features/followups/ScheduleDialog';
import { ApiError } from '@/lib/api/client';
import { useApi } from '@/lib/api/provider';
import { durationSince, formatDayLong, formatTime } from '@cura/shared';
import { keys } from '@/lib/query-keys';
import { useDoctorLive, useLiveStatus } from '@/lib/realtime';
import { WalkInDialog } from './WalkInDialog';

const GROUP_LABEL = { due: 'À l’heure', walk_in: 'Sans RDV', early: 'En avance' } as const;

/** Rafraîchit l'affichage des durées (« attend depuis 12 min ») chaque minute. */
function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function QueuePage() {
  const { doctor, isLoading } = useDoctorContext();
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title="Aucun médecin actif">Ajoutez un médecin pour ouvrir la file d’attente.</EmptyState>;
  return <Queue doctor={doctor} />;
}

function Queue({ doctor }: { doctor: DoctorDto }) {
  const api = useApi();
  const user = useCurrentUser();
  const now = useNow();
  const live = useLiveStatus();
  useDoctorLive(doctor.id);
  const types = useAppointmentTypeMap(doctor.id);
  const [walkIn, setWalkIn] = useState(false);
  const [followUp, setFollowUp] = useState<ScheduleTarget | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const queue = useQuery({
    queryKey: keys.queue(doctor.id),
    queryFn: ({ signal }) => api.get<QueueDto>('/queue', { doctorId: doctor.id }, signal),
    // Filet de sécurité si le temps réel est coupé.
    refetchInterval: live === 'live' ? 120_000 : 20_000,
  });
  const transition = useVisitTransition(doctor.id);
  const cancel = useCancelAppointment(doctor.id);
  const can = (action: Parameters<typeof canDo>[1]) => canDo(user.role, action);

  const run = async (entry: QueueEntryDto, action: VisitAction | 'cancel') => {
    setActionError(null);
    try {
      if (action === 'cancel') await cancel.mutateAsync({ id: entry.appointmentId, reason: 'Patient reparti sans consulter' });
      else await transition.mutateAsync({ id: entry.appointmentId, action, version: entry.version });
    } catch (err) {
      setActionError(
        err instanceof ApiError && err.code === 'STALE_VERSION'
          ? 'Ce rendez-vous vient d’être modifié par un collègue. La file a été actualisée : vérifiez puis recommencez.'
          : errorMessage(err),
      );
    }
  };
  const pending = (entry: QueueEntryDto) =>
    (transition.isPending && transition.variables?.id === entry.appointmentId) ||
    (cancel.isPending && cancel.variables?.id === entry.appointmentId);

  if (queue.isPending) return <Spinner />;
  if (queue.isError) return <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />;
  const { inConsultation, waiting, expected } = queue.data;
  const tz = doctor.timezone;
  const typeLabel = (id: string) => types.get(id)?.label;

  const action = (
    entry: QueueEntryDto,
    a: VisitAction | 'cancel',
    label: string,
    variant: 'primary' | 'secondary' | 'ghost' = 'secondary',
    disabled = false,
  ) =>
    can(a) && (
      <Button size="sm" variant={variant} disabled={disabled} loading={pending(entry)} onClick={() => void run(entry, a)}>
        {label}
      </Button>
    );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">File d’attente</h1>
          <p className="mt-0.5 text-ink-muted first-letter:uppercase">{formatDayLong(new Date(), tz)}</p>
        </div>
        <div className="flex items-center gap-3">
          <LiveIndicator status={live} />
          {can('walk-in') && (
            <Button onClick={() => setWalkIn(true)}>
              <UserPlus className="size-4" aria-hidden />
              Patient sans rendez-vous
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <Alert tone="danger" title="Action impossible">
          {actionError}
        </Alert>
      )}

      <Card>
        <CardHeader title="En consultation" />
        {inConsultation ? (
          <Row
            entry={inConsultation}
            icon={<Stethoscope className="size-5 text-primary" aria-hidden />}
            detail={`${typeLabel(inConsultation.appointmentTypeId) ?? ''} · depuis ${durationSince(inConsultation.consultationStartedAt ?? inConsultation.startsAt, now)}`}
            actions={
              <>
                {can('book') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setFollowUp({
                        patientId: inConsultation.patientId,
                        patientName: `${inConsultation.patientFirstName} ${inConsultation.patientLastName}`,
                        followUpOf: { appointmentId: inConsultation.appointmentId, appointmentTypeId: inConsultation.appointmentTypeId },
                      })
                    }
                  >
                    Planifier un contrôle
                  </Button>
                )}
                {action(inConsultation, 'complete', 'Terminer la consultation', 'primary')}
              </>
            }
          />
        ) : (
          <p className="px-5 py-4 text-ink-muted">Personne en consultation.</p>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={`Salle d’attente (${waiting.length})`}
            description="Ordre d’appel : RDV à l’heure, puis sans RDV, puis en avance."
          />
          {waiting.length === 0 ? (
            <EmptyState icon={<DoorOpen />} title="Salle d’attente vide" />
          ) : (
            <ol aria-label="Salle d’attente" className="divide-y divide-border">
              {waiting.map((e) => (
                <Row
                  key={e.appointmentId}
                  entry={e}
                  icon={
                    <span className="flex size-7 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                      {e.position}
                    </span>
                  }
                  detail={[
                    e.isWalkIn ? 'Sans RDV' : `RDV ${formatTime(e.startsAt, tz)}`,
                    typeLabel(e.appointmentTypeId),
                    e.checkedInAt && `attend depuis ${durationSince(e.checkedInAt, now)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  badge={
                    e.group && (
                      <Badge tone={e.group === 'due' ? 'primary' : e.group === 'walk_in' ? 'warning' : 'neutral'}>
                        {GROUP_LABEL[e.group]}
                      </Badge>
                    )
                  }
                  actions={
                    <>
                      {can('start') ? (
                        action(e, 'start', 'Appeler', 'primary', inConsultation !== null)
                      ) : (
                        // Le secrétariat installe le patient ; c'est le médecin qui l'appelle depuis son poste.
                        <span className="text-xs text-ink-muted">Appel par le médecin</span>
                      )}
                      {action(e, 'cancel', 'Reparti', 'ghost')}
                    </>
                  }
                />
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader title={`Attendus aujourd’hui (${expected.length})`} />
          {expected.length === 0 ? (
            <EmptyState icon={<Clock />} title="Plus aucun patient attendu" />
          ) : (
            <ul aria-label="Patients attendus" className="divide-y divide-border">
              {expected.map((e) => (
                <Row
                  key={e.appointmentId}
                  entry={e}
                  icon={<span className="w-12 font-semibold tabular-nums">{formatTime(e.startsAt, tz)}</span>}
                  detail={typeLabel(e.appointmentTypeId) ?? ''}
                  badge={
                    <>
                      <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
                      {e.isLate && <Badge tone="danger">En retard</Badge>}
                    </>
                  }
                  actions={
                    <>
                      {action(e, 'check-in', 'Arrivé', 'primary')}
                      {e.isLate && action(e, 'no-show', 'Absent', 'ghost')}
                    </>
                  }
                />
              ))}
            </ul>
          )}
        </Card>
      </div>

      <WalkInDialog doctor={doctor} open={walkIn} onOpenChange={setWalkIn} />
      <ScheduleDialog doctor={doctor} target={followUp} onClose={() => setFollowUp(null)} />
    </div>
  );
}

function Row({
  entry,
  icon,
  detail,
  badge,
  actions,
}: {
  entry: QueueEntryDto;
  icon: ReactNode;
  detail: string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-5 py-3" aria-label={`${entry.patientFirstName} ${entry.patientLastName}`}>
      <div className="flex w-12 shrink-0 justify-center">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate font-medium">
            {entry.patientFirstName} {entry.patientLastName}
          </p>
          {badge}
        </div>
        {detail && <p className="truncate text-xs text-ink-muted">{detail}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </li>
  );
}

function LiveIndicator({ status }: { status: ReturnType<typeof useLiveStatus> }) {
  const { label, dot } = {
    live: { label: 'En direct', dot: 'bg-success' },
    connecting: { label: 'Reconnexion…', dot: 'bg-warning' },
    offline: { label: 'Hors ligne : actualisation périodique', dot: 'bg-danger' },
  }[status];
  return (
    <span className="flex items-center gap-2 text-xs text-ink-muted" role="status">
      <span className={`size-2 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}
