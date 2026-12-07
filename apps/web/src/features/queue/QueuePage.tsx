import type { DoctorDto, QueueDto, QueueEntryDto, SlotDto } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { AlarmClock, CalendarPlus, ClipboardPen, Clock, DoorOpen, LogOut, Stethoscope, UserPlus, WifiOff } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { Alert } from '@/components/ui/alert';
import { useCurrentUser } from '@/features/auth/session';
import {
  canDo,
  useAppointmentTypeMap,
  useAppointmentTypes,
  useCancelAppointment,
  useVisitTransition,
  type VisitAction,
} from '@/features/appointments/api';
import { STATUS } from '@/features/appointments/status';
import { appointmentText } from '@/features/appointments/text';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { queueText } from './text';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { ScheduleDialog, type ScheduleTarget } from '@/features/followups/ScheduleDialog';
import { ApiError } from '@/lib/api/client';
import { useApi } from '@/lib/api/provider';
import { durationSince, formatDayLong, formatTime, localDate } from '@cura/shared';
import { BookingDialog } from '@/features/agenda/BookingDialog';
import { useFreeSlots } from '@/features/agenda/api';
import { keys } from '@/lib/query-keys';
import { saveOfflineProgram, useOnline } from '@/lib/offline-program';
import { useDoctorLive, useLiveStatus } from '@/lib/realtime';
import { DelayDialog, expectedWithDelay, useEndDelay, useTodayDelay } from './DelayDialog';
import { useInvoices } from '@/features/billing/api';
import { ChargeDialog } from '@/features/billing/ChargeDialog';
import { WalkInDialog } from './WalkInDialog';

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
  const t = useText(queueText);
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title={t.noDoctor}>{t.addDoctor}</EmptyState>;
  return <Queue doctor={doctor} />;
}

function Queue({ doctor }: { doctor: DoctorDto }) {
  const api = useApi();
  const user = useCurrentUser();
  const navigate = useNavigate();
  const t = useText(queueText);
  const tc = useText(commonText);
  const ta = useText(appointmentText);
  const now = useNow();
  const live = useLiveStatus();
  useDoctorLive(doctor.id);
  const types = useAppointmentTypeMap(doctor.id);
  const [walkIn, setWalkIn] = useState(false);
  const [delaying, setDelaying] = useState(false);
  const delay = useTodayDelay(doctor.id);
  const endDelay = useEndDelay(doctor.id);
  /** Créneau libre en cours d'où la fenêtre a été ouverte (rappelé en haut de la fenêtre). */
  const [walkInSlot, setWalkInSlot] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState<ScheduleTarget | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [booking, setBooking] = useState<SlotDto | null>(null);
  // Tous les créneaux encore libres aujourd'hui : la secrétaire voit d'un coup d'œil où placer un patient.
  const freeSlots = useFreeSlots(doctor, localDate(now, doctor.timezone), 1, { includeCurrent: true });

  const queue = useQuery({
    queryKey: keys.queue(doctor.id),
    queryFn: ({ signal }) => api.get<QueueDto>('/queue', { doctorId: doctor.id }, signal),
    // Filet de sécurité si le temps réel est coupé.
    refetchInterval: live === 'live' ? 120_000 : 20_000,
  });
  // Coupure d'internet : le dernier programme reste affiché (lecture seule) et une copie est gardée
  // sur ce poste pour le cas où la page serait rechargée sans connexion.
  const online = useOnline();
  const offline = !online || (queue.isError && queue.data !== undefined);
  const careList = useAppointmentTypes(doctor.id).data;
  useEffect(() => {
    if (!online || queue.isError || !queue.data || !freeSlots.data) return;
    const cares = Object.fromEntries((careList ?? []).map((c) => [c.id, c.label]));
    saveOfflineProgram({ userId: user.id, doctor, queue: queue.data, free: freeSlots.data, cares });
  }, [online, queue.isError, queue.data, freeSlots.data, careList, user.id, doctor]);
  const transition = useVisitTransition(doctor.id);
  const cancel = useCancelAppointment(doctor.id);
  const can = (action: Parameters<typeof canDo>[1]) => canDo(user.role, action);

  const run = async (entry: QueueEntryDto, action: VisitAction | 'cancel') => {
    setActionError(null);
    try {
      if (action === 'cancel') await cancel.mutateAsync({ id: entry.appointmentId, reason: 'Patient reparti sans consulter' });
      else await transition.mutateAsync({ id: entry.appointmentId, action, version: entry.version });
    } catch (err) {
      setActionError(err instanceof ApiError && err.code === 'STALE_VERSION' ? tc.staleVersion : errorMessage(err));
    }
  };
  const pending = (entry: QueueEntryDto) =>
    (transition.isPending && transition.variables?.id === entry.appointmentId) ||
    (cancel.isPending && cancel.variables?.id === entry.appointmentId);

  if (queue.isPending) return <Spinner />;
  if (!queue.data) return <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />;
  const { inConsultation, waiting, expected } = queue.data;
  const tz = doctor.timezone;
  // Retard annoncé en cours : heure de passage prévue de chaque patient attendu.
  const announced = delay.data;
  const around = (startsAt: string) => (announced ? formatTime(expectedWithDelay(startsAt, announced), tz) : null);
  // « Soin : Consultation » : le médecin voit clairement pour quoi le patient vient.
  const typeLabel = (id: string) => {
    const label = types.get(id)?.label;
    return label ? t.care(label) : undefined;
  };
  // Un patient ne peut être qu'une fois en salle d'attente : son autre RDV du jour attend la fin de la visite.
  const present = new Set([...waiting, ...(inConsultation ? [inConsultation] : [])].map((e) => e.patientId));
  // Programme du jour : patients attendus et créneaux libres (pas encore terminés), dans l'ordre des heures.
  const free = (freeSlots.data ?? []).filter((s) => new Date(s.endsAt) > now);
  const program = [
    ...expected.map((e) => ({ kind: 'expected' as const, at: e.startsAt, entry: e })),
    ...free.map((s) => ({ kind: 'free' as const, at: s.startsAt, slot: s })),
  ].sort((a, b) => a.at.localeCompare(b.at) || (a.kind === b.kind ? 0 : a.kind === 'expected' ? -1 : 1));

  const action = (
    entry: QueueEntryDto,
    a: VisitAction | 'cancel',
    label: string,
    variant: 'primary' | 'secondary' | 'ghost' = 'secondary',
    disabled = false,
    extra: { icon?: ReactNode; title?: string } = {},
  ) =>
    can(a) && (
      <Button
        size="sm"
        variant={variant}
        disabled={disabled}
        loading={pending(entry)}
        title={extra.title}
        onClick={() => void run(entry, a)}
      >
        {extra.icon}
        {label}
      </Button>
    );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{t.title}</h1>
          <p className="mt-0.5 text-ink-muted first-letter:uppercase">{formatDayLong(new Date(), tz)}</p>
        </div>
        <div className="flex items-center gap-3">
          <LiveIndicator status={live} />
          {can('walk-in') && (
            <Button variant="secondary" disabled={offline} onClick={() => setDelaying(true)}>
              <AlarmClock className="size-4" aria-hidden />
              {t.delayButton}
            </Button>
          )}
          {can('walk-in') && (
            <Button disabled={offline} onClick={() => setWalkIn(true)}>
              <UserPlus className="size-4" aria-hidden />
              {t.walkIn}
            </Button>
          )}
        </div>
      </div>

      {offline && (
        <Alert tone="warning" title={t.offlineTitle}>
          <span className="flex items-start gap-2">
            <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t.offlineSaved(formatTime(new Date(queue.dataUpdatedAt), tz))}
          </span>
        </Alert>
      )}

      {delay.data && (
        <Alert
          tone="info"
          title={t.delayAnnounced(formatTime(delay.data.sentAt, tz), t.delayMinutes(delay.data.minutes), delay.data.notified)}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>{t.delayActiveHint}</p>
            {can('walk-in') && (
              <Button size="sm" variant="secondary" disabled={offline} loading={endDelay.isPending} onClick={() => endDelay.mutate()}>
                {t.delayEnd}
              </Button>
            )}
          </div>
          {endDelay.isError && <p className="mt-2 text-danger">{errorMessage(endDelay.error)}</p>}
        </Alert>
      )}

      {actionError && (
        <Alert tone="danger" title={tc.actionFailed}>
          {actionError}
        </Alert>
      )}

      {/* Hors connexion, tous les boutons du programme sont désactivés d'un coup (lecture seule). */}
      <fieldset disabled={offline} className="m-0 min-w-0 space-y-6 border-0 p-0">
        <Card>
          <CardHeader title={t.inConsultation} />
          {inConsultation ? (
            <Row
              entry={inConsultation}
              icon={<Stethoscope className="size-5 text-primary" aria-hidden />}
              detail={`${typeLabel(inConsultation.appointmentTypeId) ?? ''} · ${t.since(durationSince(inConsultation.consultationStartedAt ?? inConsultation.startsAt, now))}`}
              actions={
                <>
                  {/* Le médecin écrit le compte rendu dans le dossier, avec antécédents et allergies sous les yeux. */}
                  {user.role === 'doctor' && (
                    <Button size="sm" variant="secondary" onClick={() => void navigate(`/patients/${inConsultation.patientId}#suivi`)}>
                      <ClipboardPen className="size-3.5" aria-hidden />
                      {t.openReport}
                    </Button>
                  )}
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
                      {t.planFollowUp}
                    </Button>
                  )}
                  {user.role === 'doctor' ? (
                    // Le médecin termine en indiquant les actes réalisés : l'accueil est prévenu et encaisse.
                    <FinishButton
                      entry={inConsultation}
                      doctorId={doctor.id}
                      label={t.finish}
                      loading={pending(inConsultation)}
                      onFinish={() => run(inConsultation, 'complete')}
                    />
                  ) : (
                    action(inConsultation, 'complete', t.finish, 'primary')
                  )}
                </>
              }
            />
          ) : (
            <p className="px-5 py-4 text-ink-muted">{t.nobody}</p>
          )}
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title={t.waitingRoom(waiting.length)} description={t.callOrder} />
            {waiting.length === 0 ? (
              <EmptyState icon={<DoorOpen />} title={t.emptyWaiting} />
            ) : (
              <ol aria-label={t.waitingRoomLabel} className="divide-y divide-border">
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
                      e.isWalkIn
                        ? t.walkInShort
                        : announced
                          ? t.shiftedTo(formatTime(e.startsAt, tz), around(e.startsAt)!)
                          : t.appointmentAt(formatTime(e.startsAt, tz)),
                      typeLabel(e.appointmentTypeId),
                      e.checkedInAt && t.waitingSince(durationSince(e.checkedInAt, now)),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    badge={
                      e.group && (
                        <Badge tone={e.group === 'due' ? 'primary' : e.group === 'walk_in' ? 'warning' : 'neutral'}>
                          {t.groups[e.group]}
                        </Badge>
                      )
                    }
                    actions={
                      <>
                        {can('start') ? (
                          action(e, 'start', t.call, 'primary', inConsultation !== null)
                        ) : (
                          // Le secrétariat installe le patient ; c'est le médecin qui l'appelle depuis son poste.
                          <span className="text-xs text-ink-muted">{t.calledByDoctor}</span>
                        )}
                        {action(e, 'cancel', t.left, 'secondary', false, {
                          icon: <LogOut className="size-3.5 rtl:rotate-180" aria-hidden />,
                          title: t.leftHint,
                        })}
                      </>
                    }
                  />
                ))}
              </ol>
            )}
          </Card>

          <Card>
            <CardHeader title={t.program(expected.length, free.length)} description={freeSlots.data && t.freeToday(free.length)} />
            {program.length === 0 ? (
              <EmptyState icon={<Clock />} title={t.noneExpected}>
                {t.noneExpectedHint}
              </EmptyState>
            ) : (
              <ul aria-label={t.expectedLabel} className="divide-y divide-border">
                {program.map((item) => {
                  if (item.kind === 'free') {
                    const s = item.slot;
                    const current = new Date(s.startsAt) <= now;
                    const range = t.slotRange(formatTime(s.startsAt, tz), formatTime(s.endsAt, tz));
                    return (
                      <li
                        key={s.id}
                        aria-label={`${t.free} ${formatTime(s.startsAt, tz)}`}
                        className="flex items-center gap-3 bg-surface-muted/40 px-5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums font-medium">{range}</span>
                            {current ? <Badge tone="success">{t.freeNow}</Badge> : <span className="text-sm text-ink-muted">{t.free}</span>}
                          </div>
                          {current && <p className="text-xs text-ink-muted">{t.freeNowHint}</p>}
                        </div>
                        {current
                          ? can('walk-in') && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setWalkInSlot(range);
                                  setWalkIn(true);
                                }}
                              >
                                <UserPlus className="size-3.5" aria-hidden />
                                {t.placeWalkIn}
                              </Button>
                            )
                          : can('book') && (
                              <Button size="sm" variant="ghost" title={t.bookHint} onClick={() => setBooking(s)}>
                                <CalendarPlus className="size-3.5" aria-hidden />
                                {t.bookSlot}
                              </Button>
                            )}
                      </li>
                    );
                  }
                  const e = item.entry;
                  return (
                    <Row
                      key={e.appointmentId}
                      entry={e}
                      icon={<span className="w-12 font-semibold tabular-nums">{formatTime(e.startsAt, tz)}</span>}
                      detail={typeLabel(e.appointmentTypeId) ?? ''}
                      badge={
                        <>
                          <Badge tone={STATUS[e.status].tone}>{ta.status[e.status]}</Badge>
                          {announced && (
                            <Badge tone="warning" title={t.expectedAroundTitle}>
                              {t.expectedAround(around(e.startsAt)!)}
                            </Badge>
                          )}
                          {present.has(e.patientId) ? (
                            <Badge tone="primary" title={t.alreadyHereDetail}>
                              {t.alreadyHere}
                            </Badge>
                          ) : (
                            e.isLate && <Badge tone="danger">{t.late}</Badge>
                          )}
                        </>
                      }
                      actions={
                        <>
                          {action(e, 'check-in', t.arrived, 'primary', present.has(e.patientId))}
                          {e.isLate && action(e, 'no-show', t.absent, 'ghost')}
                        </>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </fieldset>

      <DelayDialog doctor={doctor} open={delaying} onOpenChange={setDelaying} />
      <WalkInDialog
        doctor={doctor}
        slot={walkInSlot}
        open={walkIn}
        onOpenChange={(o) => {
          setWalkIn(o);
          if (!o) setWalkInSlot(null);
        }}
      />
      <ScheduleDialog doctor={doctor} target={followUp} onClose={() => setFollowUp(null)} />
      <BookingDialog doctor={doctor} slot={booking} onClose={() => setBooking(null)} />
    </div>
  );
}

/** « Terminer la consultation » du médecin : les actes d'abord (s'ils ne sont pas déjà indiqués). */
function FinishButton({
  entry,
  doctorId,
  label,
  loading,
  onFinish,
}: {
  entry: QueueEntryDto;
  doctorId: string;
  label: string;
  loading: boolean;
  onFinish: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const care = useAppointmentTypeMap(doctorId).get(entry.appointmentTypeId);
  const invoices = useInvoices(entry.patientId);
  const declared = (invoices.data?.pages ?? []).some((p) =>
    p.data.some((i) => i.appointment?.id === entry.appointmentId && i.status !== 'void'),
  );
  return (
    <>
      <Button size="sm" loading={loading} onClick={() => (declared ? void onFinish() : setOpen(true))}>
        {label}
      </Button>
      <ChargeDialog
        target={
          open
            ? {
                patientId: entry.patientId,
                patientName: `${entry.patientFirstName} ${entry.patientLastName}`,
                doctorId,
                visit: {
                  appointmentId: entry.appointmentId,
                  appointmentTypeId: entry.appointmentTypeId,
                  typeLabel: care?.label ?? '',
                  priceCents: care?.defaultPriceCents ?? 0,
                },
              }
            : null
        }
        onClose={() => setOpen(false)}
        finish={{
          onSaved: onFinish,
          onSkip: () => {
            setOpen(false);
            void onFinish();
          },
        }}
      />
    </>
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
  const t = useText(queueText);
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3" aria-label={`${entry.patientFirstName} ${entry.patientLastName}`}>
      <div className="flex w-12 shrink-0 justify-center">{icon}</div>
      <div className="min-w-48 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate font-medium">
            {entry.patientFirstName} {entry.patientLastName}
          </p>
          {badge}
        </div>
        {detail && <p className="truncate text-xs text-ink-muted">{detail}</p>}
        {entry.note && (
          <p className="mt-1 rounded bg-surface-muted px-2 py-1 text-sm whitespace-pre-line text-ink">
            <span className="font-medium">{t.noteLabel}</span> {entry.note}
          </p>
        )}
      </div>
      {/* Écran étroit (tablette, demi-écran) : les boutons passent sous le patient, jamais hors de la carte. */}
      {actions && <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>}
    </li>
  );
}

function LiveIndicator({ status }: { status: ReturnType<typeof useLiveStatus> }) {
  const t = useText(commonText);
  const label = t.live[status];
  const dot = { live: 'bg-success', connecting: 'bg-warning', offline: 'bg-danger' }[status];
  return (
    <span className="flex items-center gap-2 text-xs text-ink-muted" role="status">
      <span className={`size-2 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}
