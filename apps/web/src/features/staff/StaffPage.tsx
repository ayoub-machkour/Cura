import { type AccountDto, CreateDoctorRequest, CreateStaffUserRequest } from '@cura/shared';
import { Plus, UserCog } from 'lucide-react';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { Form, SelectField, TextField, useZodForm } from '@/components/form/form';
import { ROLE_LABELS } from '@/app/navigation';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, errorMessage, Spinner } from '@/components/ui/feedback';
import { LoadMore } from '@/components/ui/load-more';
import { useCurrentUser } from '@/features/auth/session';
import { doctorName, useDoctorContext, useDoctors } from '@/features/doctors/doctor-context';
import { formatDateShort, formatTime } from '@/lib/format';
import { useAccounts, useCreateAccount, useCreateDoctor, useSetAccountActive } from './api';

/** Fuseaux proposés : le Maroc d'abord ; tout fuseau IANA reste accepté par l'API. */
const TIMEZONES = ['Africa/Casablanca', 'Europe/Paris', 'Europe/Madrid', 'UTC'].map((tz) => ({ value: tz, label: tz }));
const STAFF_ROLE_OPTIONS = (['secretary', 'doctor', 'admin'] as const).map((r) => ({ value: r, label: ROLE_LABELS[r] }));

export function StaffPage() {
  const [dialog, setDialog] = useState<'doctor' | 'account' | null>(null);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-xl font-semibold">Personnel</h1>
      <DoctorsCard onAdd={() => setDialog('doctor')} />
      <AccountsCard onAdd={() => setDialog('account')} />
      <Dialog open={dialog === 'doctor'} onOpenChange={(o) => !o && setDialog(null)} title="Nouveau médecin" size="lg">
        <CreateDoctorForm onDone={() => setDialog(null)} />
      </Dialog>
      <Dialog
        open={dialog === 'account'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Nouveau compte"
        description="Communiquez le mot de passe en personne ; il pourra être changé ensuite."
      >
        <CreateAccountForm onDone={() => setDialog(null)} />
      </Dialog>
    </div>
  );
}

function DoctorsCard({ onAdd }: { onAdd: () => void }) {
  const doctors = useDoctors();
  return (
    <Card>
      <CardHeader
        title="Médecins"
        actions={
          <Button size="sm" variant="secondary" onClick={onAdd}>
            <Plus className="size-4" aria-hidden />
            Ajouter un médecin
          </Button>
        }
      />
      {doctors.isError ? (
        <ErrorState error={doctors.error} onRetry={() => void doctors.refetch()} />
      ) : doctors.isPending ? (
        <Spinner />
      ) : (
        <ul aria-label="Médecins" className="divide-y divide-border">
          {doctors.data.map((d) => (
            <li key={d.id} className="flex items-center gap-4 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {doctorName(d)} <span className="font-normal text-ink-muted">{d.firstName}</span>
                </p>
                <p className="text-xs text-ink-muted">
                  {d.specialty} · N° {d.registrationNumber} · {d.timezone}
                </p>
              </div>
              {!d.isActive && <Badge tone="danger">Inactif</Badge>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AccountsCard({ onAdd }: { onAdd: () => void }) {
  const me = useCurrentUser();
  const accounts = useAccounts();
  const setActive = useSetAccountActive();
  const { data: doctors = [] } = useDoctors();
  const doctorById = new Map(doctors.map((d) => [d.id, d]));
  const tz = useDoctorContext().doctor?.timezone ?? 'UTC';
  const items = accounts.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Card>
      <CardHeader
        title="Comptes"
        description="Un compte désactivé perd l’accès immédiatement, sur tous ses appareils."
        actions={
          <Button size="sm" onClick={onAdd}>
            <Plus className="size-4" aria-hidden />
            Nouveau compte
          </Button>
        }
      />
      {setActive.isError && (
        <div className="px-5 pt-4">
          <Alert tone="danger">{errorMessage(setActive.error)}</Alert>
        </div>
      )}
      {accounts.isError ? (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : accounts.isPending ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState icon={<UserCog />} title="Aucun compte" />
      ) : (
        <>
          <ul aria-label="Comptes" className="divide-y divide-border">
            {items.map((a) => (
              <AccountRow
                key={a.id}
                account={a}
                doctorLabel={a.doctorId ? doctorById.get(a.doctorId) && doctorName(doctorById.get(a.doctorId)!) : undefined}
                isMe={a.id === me.id}
                pending={setActive.isPending && setActive.variables?.id === a.id}
                onToggle={() => setActive.mutate({ id: a.id, active: !a.isActive })}
                tz={tz}
              />
            ))}
          </ul>
          <LoadMore hasMore={accounts.hasNextPage} loading={accounts.isFetchingNextPage} onLoad={() => void accounts.fetchNextPage()} />
        </>
      )}
    </Card>
  );
}

function AccountRow({
  account: a,
  doctorLabel,
  isMe,
  pending,
  onToggle,
  tz,
}: {
  account: AccountDto;
  doctorLabel?: string;
  isMe: boolean;
  pending: boolean;
  onToggle: () => void;
  tz: string;
}) {
  const role = a.role === 'patient' ? 'Patient' : ROLE_LABELS[a.role];
  return (
    <li aria-label={a.email} className="flex items-center gap-4 px-5 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate font-medium">{a.email}</p>
          <Badge tone="primary">{role}</Badge>
          {doctorLabel && <span className="text-xs text-ink-muted">{doctorLabel}</span>}
          {!a.isActive && <Badge tone="danger">Désactivé</Badge>}
          {isMe && <Badge>Vous</Badge>}
        </div>
        <p className="text-xs text-ink-muted">
          {a.lastLoginAt
            ? `Dernière connexion le ${formatDateShort(a.lastLoginAt, tz)} à ${formatTime(a.lastLoginAt, tz)}`
            : 'Jamais connecté'}
        </p>
      </div>
      {!isMe && (
        <Button size="sm" variant={a.isActive ? 'ghost' : 'secondary'} loading={pending} onClick={onToggle}>
          {a.isActive ? 'Désactiver' : 'Réactiver'}
        </Button>
      )}
    </li>
  );
}

function CreateDoctorForm({ onDone }: { onDone: () => void }) {
  const create = useCreateDoctor();
  const form = useZodForm(CreateDoctorRequest, {
    defaultValues: { firstName: '', lastName: '', specialty: '', registrationNumber: '', timezone: 'Africa/Casablanca' },
  });
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await create.mutateAsync(values);
        onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="firstName" label="Prénom" required />
        <TextField name="lastName" label="Nom" required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="specialty" label="Spécialité" placeholder="ex. Médecine générale" required />
        <TextField name="registrationNumber" label="N° d’inscription à l’Ordre" required />
      </div>
      <SelectField name="timezone" label="Fuseau horaire du cabinet" options={TIMEZONES} hint="Heures de l’agenda et des rappels." />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Ajouter le médecin
        </Button>
      </div>
    </Form>
  );
}

function CreateAccountForm({ onDone }: { onDone: () => void }) {
  const create = useCreateAccount();
  const { data: doctors = [] } = useDoctors();
  const form = useZodForm(CreateStaffUserRequest, {
    defaultValues: { email: '', password: '', role: 'secretary', doctorId: '' },
    // Champ « Médecin » masqué hors rôle médecin : sa valeur ne doit pas être envoyée.
    shouldUnregister: true,
  });
  const role = useWatch({ control: form.control, name: 'role' });
  const doctorOptions = doctors.filter((d) => d.isActive).map((d) => ({ value: d.id, label: `${doctorName(d)} — ${d.specialty}` }));
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await create.mutateAsync(values);
        onDone();
      }}
    >
      <TextField name="email" label="Email" type="email" autoComplete="off" required />
      <TextField
        name="password"
        label="Mot de passe provisoire"
        type="password"
        autoComplete="new-password"
        hint="12 caractères minimum"
        required
      />
      <SelectField name="role" label="Rôle" options={STAFF_ROLE_OPTIONS} required />
      {role === 'doctor' && <SelectField name="doctorId" label="Médecin" options={doctorOptions} placeholder="Choisir…" required />}
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Créer le compte
        </Button>
      </div>
    </Form>
  );
}
