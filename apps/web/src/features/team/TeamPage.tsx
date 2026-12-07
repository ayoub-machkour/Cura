import {
  ACTIVITY_ACTION_LABELS,
  addDays,
  CreateInternRequest,
  CreateReplacementRequest,
  CreateSecretaryRequest,
  formatBirthDate,
  formatDateShort,
  formatTime,
  localDate,
  LIMITS,
  type PracticeAccessDto,
  ResetStaffPasswordRequest,
  type TeamDto,
  UpdatePracticeAccessRequest,
} from '@cura/shared';
import { CalendarRange, GraduationCap, History, KeyRound, Stethoscope, UserPlus, UsersRound } from 'lucide-react';
import { Link } from 'react-router';
import { useState } from 'react';
import { Form, TextField, useZodForm, PasswordField } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { LoadMore } from '@/components/ui/load-more';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import {
  useActivity,
  useAddIntern,
  useAddReplacement,
  useAddSecretary,
  useEndAccess,
  useResetSecretaryPassword,
  useSetSecretaryActive,
  useTeam,
  useUpdatePeriod,
} from './api';

type Secretary = TeamDto['secretaries'][number];
const secretaryName = (s: Secretary) => (s.firstName ? `${s.firstName} ${s.lastName ?? ''}`.trim() : s.email);

const STATUS: Record<PracticeAccessDto['status'], { label: string; tone: BadgeTone }> = {
  active: { label: 'En cours', tone: 'success' },
  upcoming: { label: 'À venir', tone: 'info' },
  ended: { label: 'Terminé', tone: 'neutral' },
};
const KIND = { replacement: 'Remplaçant', intern: 'Stagiaire' } as const;

type DialogState =
  | { kind: 'replacement' | 'intern' }
  | { kind: 'period' | 'end'; access: PracticeAccessDto }
  | { kind: 'activity'; title: string; path: string }
  | { kind: 'secretary' }
  | { kind: 'reset' | 'toggle'; secretary: Secretary }
  | null;

/**
 * Équipe du cabinet : le médecin titulaire, et les accès DATÉS des remplaçants et stagiaires.
 * À la date de fin (ou à « Mettre fin »), l'accès se coupe : la personne ne peut plus se connecter.
 */
export function TeamPage() {
  const team = useTeam();
  const [dialog, setDialog] = useState<DialogState>(null);
  const close = () => setDialog(null);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Équipe</h1>
          <p className="mt-0.5 text-ink-muted">Remplaçants et stagiaires : un accès daté, coupé automatiquement à la fin.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setDialog({ kind: 'intern' })}>
            <GraduationCap className="size-4" aria-hidden />
            Ajouter un stagiaire
          </Button>
          <Button onClick={() => setDialog({ kind: 'replacement' })}>
            <UserPlus className="size-4" aria-hidden />
            Ajouter un remplaçant
          </Button>
        </div>
      </div>

      {team.isError ? (
        <ErrorState error={team.error} onRetry={() => void team.refetch()} />
      ) : team.isPending ? (
        <Spinner />
      ) : (
        <>
          <Card>
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Stethoscope className="size-4" aria-hidden />
                  Médecin titulaire
                </span>
              }
            />
            <p className="px-5 py-4">
              {team.data.titular ? (
                <>
                  <span className="font-medium">
                    Dr {team.data.titular.firstName} {team.data.titular.lastName}
                  </span>{' '}
                  <span className="text-ink-muted">· {team.data.titular.specialty}</span>
                </>
              ) : (
                <span className="text-ink-muted">Aucun titulaire : ajoutez le médecin du cabinet (page Personnel).</span>
              )}
            </p>
          </Card>

          <SecretariatCard secretaries={team.data.secretaries} onDialog={setDialog} />

          <Card>
            <CardHeader title="Accès temporaires" />
            {team.data.accesses.length === 0 ? (
              <EmptyState icon={<UsersRound />} title="Aucun remplaçant ni stagiaire">
                Ajoutez un remplaçant pour vos absences, ou un stagiaire pour sa période de stage.
              </EmptyState>
            ) : (
              <ul aria-label="Accès temporaires" className="divide-y divide-border">
                {team.data.accesses.map((a) => (
                  <li key={a.id} aria-label={`${a.firstName} ${a.lastName}`} className="flex flex-wrap items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">
                          {a.kind === 'replacement' ? 'Dr ' : ''}
                          {a.firstName} {a.lastName}
                        </p>
                        <Badge>{KIND[a.kind]}</Badge>
                        <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                      </div>
                      <p className="text-xs text-ink-muted">
                        Du {formatBirthDate(a.startsOn)} au {formatBirthDate(a.endsOn)} · {a.email}
                        {a.revokedAt && ' · arrêté avant la date prévue'}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setDialog({
                            kind: 'activity',
                            title: `Activité de ${a.kind === 'replacement' ? 'Dr ' : ''}${a.firstName} ${a.lastName}`,
                            path: `/team/${a.id}`,
                          })
                        }
                        aria-label={`Activité de ${a.firstName} ${a.lastName}`}
                      >
                        <History className="size-3.5" aria-hidden />
                        Activité
                      </Button>
                      {a.status !== 'ended' && (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'period', access: a })}>
                            <CalendarRange className="size-3.5" aria-hidden />
                            Modifier les dates
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'end', access: a })}>
                            Mettre fin
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      <Dialog open={dialog?.kind === 'replacement'} onOpenChange={(o) => !o && close()} title="Ajouter un remplaçant" size="lg">
        <ReplacementForm onDone={close} />
      </Dialog>
      <Dialog open={dialog?.kind === 'intern'} onOpenChange={(o) => !o && close()} title="Ajouter un stagiaire" size="lg">
        <InternForm onDone={close} />
      </Dialog>
      <Dialog open={dialog?.kind === 'period'} onOpenChange={(o) => !o && close()} title="Modifier les dates d’accès" size="sm">
        {dialog?.kind === 'period' && <PeriodForm access={dialog.access} onDone={close} />}
      </Dialog>
      <Dialog open={dialog?.kind === 'end'} onOpenChange={(o) => !o && close()} title="Mettre fin à l’accès" size="sm">
        {dialog?.kind === 'end' && <EndAccess access={dialog.access} onDone={close} />}
      </Dialog>
      <Dialog
        open={dialog?.kind === 'secretary'}
        onOpenChange={(o) => !o && close()}
        title="Ajouter une secrétaire"
        description="Remettez-lui le mot de passe en personne : elle choisira le sien à sa première connexion."
        size="lg"
      >
        <SecretaryForm onDone={close} />
      </Dialog>
      <Dialog
        open={dialog?.kind === 'reset'}
        onOpenChange={(o) => !o && close()}
        title="Réinitialiser le mot de passe"
        description="Ses sessions ouvertes sont coupées. Elle choisira un nouveau mot de passe à sa prochaine connexion."
        size="sm"
      >
        {dialog?.kind === 'reset' && <ResetPasswordForm secretary={dialog.secretary} onDone={close} />}
      </Dialog>
      <Dialog
        open={dialog?.kind === 'toggle'}
        onOpenChange={(o) => !o && close()}
        title={dialog?.kind === 'toggle' && !dialog.secretary.isActive ? 'Réactiver le compte' : 'Désactiver le compte'}
        size="sm"
      >
        {dialog?.kind === 'toggle' && <ToggleSecretary secretary={dialog.secretary} onDone={close} />}
      </Dialog>
      <Dialog
        open={dialog?.kind === 'activity'}
        onOpenChange={(o) => !o && close()}
        title={dialog?.kind === 'activity' ? dialog.title : ''}
        size="lg"
      >
        {dialog?.kind === 'activity' && <ActivityLog path={dialog.path} />}
      </Dialog>
    </div>
  );
}

/**
 * Journal d'un membre de l'équipe : ce qu'il a fait, quand, sur quel dossier (jamais les valeurs
 * saisies). Un remplaçant agit sur votre agenda : ses actions restent distinctes des vôtres.
 */
function ActivityLog({ path }: { path: string }) {
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  const log = useActivity(path);
  if (log.isError) return <ErrorState error={log.error} onRetry={() => void log.refetch()} />;
  if (log.isPending) return <Spinner />;
  const items = log.data.pages.flatMap((p) => p.data);
  if (items.length === 0) {
    return (
      <EmptyState icon={<History />} title="Aucune action enregistrée">
        Les dossiers créés ou modifiés, consultations, rendez-vous et tarifs apparaîtront ici.
      </EmptyState>
    );
  }
  return (
    <div className="space-y-3">
      <ul aria-label="Activité" className="max-h-[60vh] divide-y divide-border overflow-y-auto rounded-md border border-border">
        {items.map((a) => (
          <li key={a.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5">
            <span className="w-32 shrink-0 text-xs tabular-nums text-ink-muted">
              {formatDateShort(a.at, tz)} {formatTime(a.at, tz)}
            </span>
            <span className="font-medium">{ACTIVITY_ACTION_LABELS[a.action]}</span>
            {a.patient && (
              <Link to={`/patients/${a.patient.id}`} className="text-primary hover:underline">
                {a.patient.firstName} {a.patient.lastName}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <LoadMore hasMore={log.hasNextPage} loading={log.isFetchingNextPage} onLoad={() => void log.fetchNextPage()} />
    </div>
  );
}

/**
 * Secrétariat permanent, géré par le médecin : comptes nominatifs (chacun son mot de passe),
 * réinitialisation d'un mot de passe oublié, désactivation au départ, journal d'activité.
 */
function SecretariatCard({ secretaries, onDialog }: { secretaries: Secretary[]; onDialog: (d: DialogState) => void }) {
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  const active = secretaries.filter((s) => s.isActive).length;
  const full = active >= LIMITS.maxSecretaries;
  return (
    <Card>
      <CardHeader
        title="Secrétariat"
        description="Chaque secrétaire a son propre compte et son mot de passe ; ce que chacune fait est tracé à son nom."
        actions={
          <Button
            size="sm"
            variant="secondary"
            disabled={full}
            title={full ? `${LIMITS.maxSecretaries} comptes actifs au plus : désactivez un compte d’abord.` : undefined}
            onClick={() => onDialog({ kind: 'secretary' })}
          >
            <UserPlus className="size-4" aria-hidden />
            Ajouter une secrétaire
          </Button>
        }
      />
      {secretaries.length === 0 ? (
        <EmptyState icon={<UsersRound />} title="Aucune secrétaire">
          Ajoutez le compte de votre secrétaire : elle accède à l’agenda, à la file d’attente et aux dossiers administratifs.
        </EmptyState>
      ) : (
        <ul aria-label="Secrétariat" className="divide-y divide-border">
          {secretaries.map((s) => {
            const name = secretaryName(s);
            return (
              <li key={s.userId} aria-label={name} className="flex flex-wrap items-center gap-4 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{name}</p>
                    {!s.isActive && <Badge>Désactivé</Badge>}
                    {s.isActive && s.mustChangePassword && <Badge tone="warning">Mot de passe à choisir</Badge>}
                  </div>
                  <p className="truncate text-xs text-ink-muted">
                    {s.firstName ? `${s.email} · ` : ''}
                    {s.lastLoginAt
                      ? `Dernière connexion le ${formatDateShort(s.lastLoginAt, tz)} à ${formatTime(s.lastLoginAt, tz)}`
                      : 'Jamais connectée'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onDialog({ kind: 'activity', title: `Activité de ${name}`, path: `/team/secretaries/${s.userId}` })}
                    aria-label={`Activité de ${name}`}
                  >
                    <History className="size-3.5" aria-hidden />
                    Activité
                  </Button>
                  {s.isActive && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onDialog({ kind: 'reset', secretary: s })}
                      aria-label={`Réinitialiser le mot de passe de ${name}`}
                    >
                      <KeyRound className="size-3.5" aria-hidden />
                      Mot de passe
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onDialog({ kind: 'toggle', secretary: s })}
                    aria-label={`${s.isActive ? 'Désactiver' : 'Réactiver'} le compte de ${name}`}
                  >
                    {s.isActive ? 'Désactiver' : 'Réactiver'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function SecretaryForm({ onDone }: { onDone: () => void }) {
  const add = useAddSecretary();
  const form = useZodForm(CreateSecretaryRequest, { defaultValues: { firstName: '', lastName: '', email: '', password: '' } });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        await add.mutateAsync(v);
        onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="firstName" label="Prénom" autoComplete="off" required />
        <TextField name="lastName" label="Nom" autoComplete="off" required />
      </div>
      <AccountFields />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>
          Créer le compte
        </Button>
      </div>
    </Form>
  );
}

function ResetPasswordForm({ secretary, onDone }: { secretary: Secretary; onDone: () => void }) {
  const reset = useResetSecretaryPassword();
  const form = useZodForm(ResetStaffPasswordRequest, { defaultValues: { password: '' } });
  return (
    <Form
      form={form}
      onSubmit={async ({ password }) => {
        await reset.mutateAsync({ userId: secretary.userId, password });
        onDone();
      }}
    >
      <p>
        Nouveau mot de passe temporaire pour <strong>{secretaryName(secretary)}</strong>.
      </p>
      <PasswordField
        name="password"
        label="Mot de passe provisoire"
        autoComplete="new-password"
        hint="12 caractères minimum, à remettre en personne"
        required
      />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>
          Réinitialiser
        </Button>
      </div>
    </Form>
  );
}

function ToggleSecretary({ secretary, onDone }: { secretary: Secretary; onDone: () => void }) {
  const toggle = useSetSecretaryActive();
  const activate = !secretary.isActive;
  return (
    <div className="space-y-4">
      <p>
        <strong>{secretaryName(secretary)}</strong>{' '}
        {activate
          ? 'pourra de nouveau se connecter avec son mot de passe.'
          : 'ne pourra plus se connecter, et ses sessions ouvertes sont coupées immédiatement. Son journal d’activité est conservé.'}
      </p>
      {toggle.isError && <Alert tone="danger">{errorMessage(toggle.error)}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Retour
        </Button>
        <Button
          variant={activate ? 'primary' : 'danger'}
          loading={toggle.isPending}
          onClick={() => toggle.mutate({ userId: secretary.userId, active: activate }, { onSuccess: onDone })}
        >
          {activate ? 'Réactiver' : 'Désactiver maintenant'}
        </Button>
      </div>
    </div>
  );
}

/** Période proposée par défaut : aujourd'hui (jour du cabinet) et deux semaines. */
function useDefaultPeriod() {
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  const today = localDate(new Date(), tz);
  return { startsOn: today, endsOn: addDays(today, 13) };
}

function PeriodFields() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField name="startsOn" label="Du" type="date" required />
      <TextField name="endsOn" label="Au (inclus)" type="date" hint="Un an au plus, renouvelable" required />
    </div>
  );
}

function AccountFields() {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField name="email" label="Email de connexion" type="email" autoComplete="off" required />
      <PasswordField
        name="password"
        label="Mot de passe provisoire"
        autoComplete="new-password"
        hint="12 caractères minimum, à remettre en personne"
        required
      />
    </div>
  );
}

function ReplacementForm({ onDone }: { onDone: () => void }) {
  const add = useAddReplacement();
  const form = useZodForm(CreateReplacementRequest, {
    defaultValues: { firstName: '', lastName: '', specialty: '', registrationNumber: '', email: '', password: '', ...useDefaultPeriod() },
  });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        await add.mutateAsync(v);
        onDone();
      }}
    >
      <Alert>
        Pendant sa période, il a les mêmes droits que vous sur votre agenda, vos dossiers, vos soins et tarifs (pas sur l’équipe). Tout ce
        qu’il fait est tracé à son nom (bouton « Activité »).
      </Alert>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="firstName" label="Prénom" required />
        <TextField name="lastName" label="Nom" required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="specialty" label="Spécialité" placeholder="ex. Médecine générale" required />
        <TextField
          name="registrationNumber"
          label="N° d’inscription à l’Ordre des médecins"
          hint="Numéro du remplaçant au Conseil national de l’Ordre des médecins, inscrit sur sa carte de l’Ordre. Il permet de savoir quel médecin a vu chaque patient."
          required
        />
      </div>
      <AccountFields />
      <PeriodFields />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Ajouter le remplaçant
        </Button>
      </div>
    </Form>
  );
}

function InternForm({ onDone }: { onDone: () => void }) {
  const add = useAddIntern();
  const form = useZodForm(CreateInternRequest, {
    defaultValues: { firstName: '', lastName: '', email: '', password: '', ...useDefaultPeriod() },
  });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        await add.mutateAsync(v);
        onDone();
      }}
    >
      <Alert>Il consulte l’agenda, la file et les dossiers, en lecture seule : il ne modifie ni ne supprime rien.</Alert>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="firstName" label="Prénom" required />
        <TextField name="lastName" label="Nom" required />
      </div>
      <AccountFields />
      <PeriodFields />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Ajouter le stagiaire
        </Button>
      </div>
    </Form>
  );
}

function PeriodForm({ access, onDone }: { access: PracticeAccessDto; onDone: () => void }) {
  const update = useUpdatePeriod();
  const form = useZodForm(UpdatePracticeAccessRequest, { defaultValues: { startsOn: access.startsOn, endsOn: access.endsOn } });
  return (
    <Form
      form={form}
      onSubmit={async (v) => {
        await update.mutateAsync({ id: access.id, ...v });
        onDone();
      }}
    >
      <PeriodFields />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>
          Enregistrer
        </Button>
      </div>
    </Form>
  );
}

function EndAccess({ access, onDone }: { access: PracticeAccessDto; onDone: () => void }) {
  const end = useEndAccess();
  return (
    <div className="space-y-4">
      <p>
        <strong>
          {access.firstName} {access.lastName}
        </strong>{' '}
        ne pourra plus se connecter, et ses sessions ouvertes sont coupées immédiatement.
      </p>
      {end.isError && <Alert tone="danger">{errorMessage(end.error)}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Retour
        </Button>
        <Button variant="danger" loading={end.isPending} onClick={() => end.mutate(access.id, { onSuccess: onDone })}>
          Mettre fin maintenant
        </Button>
      </div>
    </div>
  );
}
