import { BLOOD_TYPES, type MedicalProfileDto, UpdateMedicalProfileRequest } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, Lock, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Form, PhoneField, SelectField, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, Spinner } from '@/components/ui/feedback';
import { useApi } from '@/lib/api/provider';
import { formatDateShort, formatTime } from '@cura/shared';
import { keys } from '@/lib/query-keys';
import { PhoneNumber } from '@/components/ui/phone';

const BLOOD_OPTIONS = BLOOD_TYPES.map((t) => ({ value: t, label: t }));

/**
 * Profil médical, réservé au médecin (et au patient dans son application).
 * Données de santé : jamais chargées pour un autre rôle, chaque modification est tracée côté API.
 */
/** `readOnly` : stagiaire (lecture pour sa formation, jamais de modification). */
export function MedicalProfileCard({ patientId, timezone, readOnly = false }: { patientId: string; timezone: string; readOnly?: boolean }) {
  const api = useApi();
  const [editing, setEditing] = useState(false);
  const profile = useQuery({
    queryKey: keys.medicalProfile(patientId),
    queryFn: ({ signal }) => api.get<MedicalProfileDto>(`/patients/${patientId}/medical-profile`, undefined, signal),
    // Données de santé : pas de conservation en cache au-delà de l'écran.
    gcTime: 0,
  });

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <HeartPulse className="size-4 text-danger" aria-hidden />
            Profil médical
          </span>
        }
        description={
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            Visible uniquement par le médecin et le patient
          </span>
        }
        actions={
          profile.isSuccess &&
          !readOnly &&
          profile.data.updatedAt !== null && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" aria-hidden />
              Modifier le profil médical
            </Button>
          )
        }
      />
      {profile.isPending ? (
        <Spinner />
      ) : profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        <CardBody>
          <ProfileView profile={profile.data} timezone={timezone} onFill={readOnly ? undefined : () => setEditing(true)} />
        </CardBody>
      )}
      <Dialog open={editing} onOpenChange={setEditing} title="Profil médical" size="lg">
        {profile.data && <ProfileForm profile={profile.data} onDone={() => setEditing(false)} />}
      </Dialog>
    </Card>
  );
}

/** Les trois rubriques restent visibles même vides : on voit tout de suite ce qu'il faut saisir. */
function ProfileView({ profile: p, timezone, onFill }: { profile: MedicalProfileDto; timezone: string; onFill?: () => void }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {p.updatedAt === null && (
        <div className="space-y-2 sm:col-span-2">
          <p className="text-ink-muted">
            Rien n’est encore renseigné. À compléter : le groupe sanguin, un contact à prévenir en cas d’urgence (nom et téléphone) et des
            notes utiles au médecin.
          </p>
          {onFill && (
            <Button size="sm" onClick={onFill}>
              <Pencil className="size-3.5" aria-hidden />
              Renseigner le groupe sanguin et le contact d’urgence
            </Button>
          )}
        </div>
      )}
      <Entry label="Groupe sanguin">{p.bloodType}</Entry>
      <Entry label="Contact d’urgence">
        {p.emergencyContactName && (
          <>
            {p.emergencyContactName} · <PhoneNumber value={p.emergencyContactPhone ?? ''} />
          </>
        )}
      </Entry>
      <Entry label="Notes" className="sm:col-span-2">
        {p.notes && <p className="whitespace-pre-line">{p.notes}</p>}
      </Entry>
      {p.updatedAt && (
        <p className="text-xs text-ink-subtle sm:col-span-2">
          Mis à jour le {formatDateShort(p.updatedAt, timezone)} à {formatTime(p.updatedAt, timezone)}
        </p>
      )}
    </dl>
  );
}

function Entry({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const empty = children === null || children === undefined || children === false || children === '';
  return (
    <div className={className}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-1">{empty ? <span className="text-ink-subtle">Non renseigné</span> : children}</dd>
    </div>
  );
}

/** Remplacement complet du profil, validé par le schéma partagé (contact d'urgence complet). */
function ProfileForm({ profile, onDone }: { profile: MedicalProfileDto; onDone: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: UpdateMedicalProfileRequest) => api.put<MedicalProfileDto>(`/patients/${profile.patientId}/medical-profile`, body),
    onSuccess: (updated) => qc.setQueryData(keys.medicalProfile(profile.patientId), updated),
  });
  const form = useZodForm(UpdateMedicalProfileRequest, {
    defaultValues: {
      bloodType: profile.bloodType ?? undefined,
      emergencyContactName: profile.emergencyContactName ?? '',
      emergencyContactPhone: profile.emergencyContactPhone ?? '',
      notes: profile.notes ?? '',
    },
  });
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await save.mutateAsync(values);
        onDone();
      }}
    >
      <SelectField name="bloodType" label="Groupe sanguin" options={BLOOD_OPTIONS} placeholder="Non renseigné" className="max-w-48" />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="emergencyContactName" label="Contact d’urgence" autoComplete="off" />
        <PhoneField name="emergencyContactPhone" label="Téléphone du contact" hint={undefined} />
      </div>
      <TextareaField name="notes" label="Notes" hint="2000 caractères maximum" rows={4} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Annuler
        </Button>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Enregistrer
        </Button>
      </div>
    </Form>
  );
}
