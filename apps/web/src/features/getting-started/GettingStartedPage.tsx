import { addDays, type DoctorDto, localDate, type Page, type SlotDto, startOfLocalDay } from '@cura/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleDashed } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, Spinner } from '@/components/ui/feedback';
import { useAppointmentTypes } from '@/features/appointments/api';
import { useDoctorProfile } from '@/features/doctor-profile/api';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useTeam } from '@/features/team/api';
import { useText } from '@/i18n';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { readFlag, setFlag, useFlag } from './progress';
import { startText } from './text';

export function GettingStartedPage() {
  const { doctor, isLoading } = useDoctorContext();
  const t = useText(startText);
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title={t.noDoctor} />;
  return <Checklist doctor={doctor} />;
}

type State = 'loading' | 'error' | 'done' | 'todo';
const stateOf = (q: { isPending: boolean; isError: boolean }, done: boolean): State =>
  q.isPending ? 'loading' : q.isError ? 'error' : done ? 'done' : 'todo';

/**
 * Ce qu'il faut pour que le cabinet tourne, calculé sur les vraies données : chaque étape se coche
 * dès qu'elle est faite (rien à déclarer). Les boutons disent ce qu'ils font.
 */
function Checklist({ doctor }: { doctor: DoctorDto }) {
  const api = useApi();
  const navigate = useNavigate();
  const t = useText(startText);
  const tz = doctor.timezone;

  const profile = useDoctorProfile(doctor.id);
  const types = useAppointmentTypes(doctor.id);
  const team = useTeam();
  const today = localDate(new Date(), tz);
  const from = new Date().toISOString();
  const to = startOfLocalDay(addDays(today, 60), tz).toISOString();
  const slots = useQuery({
    queryKey: [...keys.doctor(doctor.id), 'getting-started', 'slots'],
    queryFn: ({ signal }) => api.get<Page<SlotDto>>(`/doctors/${doctor.id}/slots`, { from, to, limit: 1 }, signal),
  });
  const checked = useFlag('closuresChecked', doctor.id);
  const noSecretary = useFlag('noSecretary', doctor.id);

  const activeTypes = types.data?.filter((s) => s.isActive).length ?? 0;
  const secretaries = team.data?.secretaries.filter((s) => s.isActive).length ?? 0;

  const steps: StepProps[] = [
    {
      title: t.profile.title,
      hint: t.profile.hint,
      doneHint: t.profile.doneHint,
      state: stateOf(profile, profile.data?.updatedAt != null),
      action: t.profile.action,
      edit: t.profile.edit,
      onAction: () => void navigate('/profil-medecin'),
    },
    {
      title: t.services.title,
      hint: t.services.hint,
      doneHint: t.services.doneHint(activeTypes),
      state: stateOf(types, activeTypes > 0),
      action: t.services.action,
      edit: t.services.edit,
      onAction: () => void navigate('/soins'),
    },
    {
      title: t.slots.title,
      hint: t.slots.hint,
      doneHint: t.slots.doneHint,
      state: stateOf(slots, (slots.data?.data.length ?? 0) > 0),
      action: t.slots.action,
      edit: t.slots.edit,
      onAction: () => void navigate('/creneaux'),
    },
    {
      title: t.secretary.title,
      hint: t.secretary.hint,
      doneHint: secretaries > 0 ? t.secretary.doneHint(secretaries) : t.secretary.withoutHint,
      state: stateOf(team, secretaries > 0 || noSecretary),
      action: t.secretary.action,
      edit: secretaries > 0 ? t.secretary.edit : t.secretary.action,
      onAction: () => void navigate('/equipe'),
      optional: t.secretary.skip,
      extra:
        secretaries === 0 && !team.isPending ? (
          <Button variant="secondary" onClick={() => setFlag('noSecretary', doctor.id, !noSecretary)}>
            {noSecretary ? t.secretary.undoWithout : t.secretary.without}
          </Button>
        ) : null,
    },
    {
      title: t.closures.title,
      hint: t.closures.hint,
      doneHint: t.closures.doneHint,
      state: checked ? 'done' : 'todo',
      action: t.closures.action,
      edit: t.closures.action,
      onAction: () => void navigate('/fermetures'),
      extra: !checked && (
        <Button variant="secondary" onClick={() => setFlag('closuresChecked', doctor.id, true)}>
          {t.closures.confirm}
        </Button>
      ),
    },
  ];
  const done = steps.filter((s) => s.state === 'done').length;
  const ready = done === steps.length;
  // Les 5 étapes faites : « Premiers pas » quitte le menu. Une étape défaite (dernier soin
  // désactivé…) l'y remet.
  const settled = steps.every((s) => s.state === 'done' || s.state === 'todo');
  useEffect(() => {
    if (settled && readFlag('done', doctor.id) !== ready) setFlag('done', doctor.id, ready);
  }, [settled, ready, doctor.id]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="mt-1 text-ink-muted">{t.intro}</p>
        <p className="mt-2 text-sm font-medium">{t.progress(done, steps.length)}</p>
      </div>
      {ready && (
        <Alert tone="success" title={t.allDone}>
          <p>{t.leavesMenu}</p>
          <Button className="mt-2" onClick={() => void navigate('/file')}>
            {t.openQueue}
          </Button>
        </Alert>
      )}
      <ol className="space-y-3">
        {steps.map((step, i) => (
          <Step key={step.title} index={i + 1} {...step} />
        ))}
      </ol>
    </div>
  );
}

interface StepProps {
  title: string;
  hint: string;
  doneHint: string;
  state: State;
  action: string;
  edit: string;
  onAction: () => void;
  /** Texte qui explique pourquoi l'étape peut attendre. */
  optional?: string;
  extra?: ReactNode;
}

function Step({ index, title, hint, doneHint, state, action, edit, onAction, optional, extra }: StepProps & { index: number }) {
  const t = useText(startText);
  const isDone = state === 'done';
  return (
    <li aria-label={title}>
      <Card className="flex gap-4 p-5">
        {isDone ? (
          <CircleCheck className="mt-0.5 size-6 shrink-0 text-success" aria-hidden />
        ) : (
          <CircleDashed className="mt-0.5 size-6 shrink-0 text-ink-muted" aria-hidden />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">
              {index}. {title}
            </h2>
            {state === 'done' && <Badge tone="success">{t.done}</Badge>}
            {state === 'todo' && <Badge tone={optional ? 'neutral' : 'warning'}>{optional ? t.optional : t.todo}</Badge>}
          </div>
          <p className="text-sm text-ink-muted">{isDone ? doneHint : hint}</p>
          {!isDone && optional && <p className="text-sm text-ink-muted">{optional}</p>}
          {state === 'error' && <p className="text-sm text-danger">{t.loadFailed}</p>}
          {state === 'loading' ? (
            <Spinner />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant={isDone ? 'secondary' : 'primary'} onClick={onAction}>
                {isDone ? edit : action}
              </Button>
              {extra}
            </div>
          )}
        </div>
      </Card>
    </li>
  );
}
