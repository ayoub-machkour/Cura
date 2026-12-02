import { BLOOD_TYPES, type MedicalProfileDto, UpdateMedicalProfileRequest } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, Lock, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Form, PhoneField, SelectField, TextareaField, TextField, useZodForm } from '@/components/form/form';
import { ListField } from '@/components/form/list-field';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, Spinner } from '@/components/ui/feedback';
import { useApi } from '@/lib/api/provider';
import { formatDateShort, formatTime } from '@cura/shared';
import { formatPhone } from '@cura/shared';
import { keys } from '@/lib/query-keys';

const BLOOD_OPTIONS = BLOOD_TYPES.map((t) => ({ value: t, label: t }));

const LISTS = [
  { name: 'allergies', label: 'Allergies', placeholder: 'ex. Pénicilline' },
  { name: 'chronicConditions', label: 'Maladies chroniques', placeholder: 'ex. Diabète de type 2' },
  { name: 'currentMedications', label: 'Traitements en cours', placeholder: 'ex. Metformine 500 mg' },
  { name: 'pastSurgeries', label: 'Antécédents chirurgicaux', placeholder: 'ex. Appendicectomie (2015)' },
] as const;

/**
 * Profil médical — réservé au médecin (et au patient dans son application).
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
          !readOnly && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" aria-hidden />
              Mettre à jour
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
          <ProfileView profile={profile.data} timezone={timezone} />
        </CardBody>
      )}
      <Dialog open={editing} onOpenChange={setEditing} title="Profil médical" size="lg">
        {profile.data && <ProfileForm profile={profile.data} onDone={() => setEditing(false)} />}
      </Dialog>
    </Card>
  );
}

function ProfileView({ profile: p, timezone }: { profile: MedicalProfileDto; timezone: string }) {
  if (p.updatedAt === null) return <p className="text-ink-muted">Profil non renseigné.</p>;
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      <Entry label="Groupe sanguin">{p.bloodType}</Entry>
      <Entry label="Contact d’urgence">
        {p.emergencyContactName && `${p.emergencyContactName} — ${formatPhone(p.emergencyContactPhone ?? '')}`}
      </Entry>
      {LISTS.map((l) => (
        <Entry key={l.name} label={l.label}>
          {p[l.name].length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {p[l.name].map((item) => (
                <li
                  key={item}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${l.name === 'allergies' ? 'bg-danger-soft text-danger' : 'bg-surface-muted'}`}
                >
                  {item}
                </li>
              ))}
            </ul>
          )}
        </Entry>
      ))}
      <Entry label="Notes" className="sm:col-span-2">
        {p.notes && <p className="whitespace-pre-line">{p.notes}</p>}
      </Entry>
      <p className="text-xs text-ink-subtle sm:col-span-2">
        Mis à jour le {formatDateShort(p.updatedAt, timezone)} à {formatTime(p.updatedAt, timezone)}
      </p>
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

/** Remplacement complet du profil, validé par le schéma partagé (listes dédoublonnées, contact d'urgence complet). */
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
      allergies: profile.allergies,
      chronicConditions: profile.chronicConditions,
      currentMedications: profile.currentMedications,
      pastSurgeries: profile.pastSurgeries,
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
      {LISTS.map((l) => (
        <ListField key={l.name} name={l.name} label={l.label} placeholder={l.placeholder} hint="Entrée pour ajouter" />
      ))}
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
