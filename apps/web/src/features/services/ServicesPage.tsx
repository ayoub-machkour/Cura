import { type AppointmentTypeDto, CreateAppointmentTypeRequest, type DoctorDto, UpdateAppointmentTypeRequest } from '@cura/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Stethoscope } from 'lucide-react';
import { useState } from 'react';
import { CheckboxField, Form, NumberField, SelectField, TextField, useZodForm } from '@/components/form/form';
import { ColorField, MoneyField } from '@/components/form/special-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { useAppointmentTypes } from '@/features/appointments/api';
import { type StaffUser, useCurrentUser } from '@/features/auth/session';
import { doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { formatPrice, LIMITS } from '@cura/shared';

const LABEL_HINT = `${LIMITS.appointmentTypeLabel.min} à ${LIMITS.appointmentTypeLabel.max} caractères, avec des lettres`;

/** Un médecin gère SES soins ; les motifs communs au cabinet relèvent de l'administrateur (règle de l'API). */
const canEdit = (user: StaffUser, type: AppointmentTypeDto) =>
  user.role === 'admin' || (type.doctorId !== null && type.doctorId === user.doctorId);

function useInvalidateTypes() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['appointment-types'] });
}

export function ServicesPage() {
  const { doctor, isLoading } = useDoctorContext();
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title="Aucun médecin actif" />;
  return <Services doctor={doctor} />;
}

function Services({ doctor }: { doctor: DoctorDto }) {
  const user = useCurrentUser();
  const types = useAppointmentTypes(doctor.id);
  const [editing, setEditing] = useState<AppointmentTypeDto | 'new' | null>(null);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Soins et tarifs</h1>
          <p className="mt-0.5 text-ink-muted">Proposés par {doctorName(doctor)} : ses soins et les motifs communs au cabinet.</p>
        </div>
        <Button onClick={() => setEditing('new')}>
          <Plus className="size-4" aria-hidden />
          Nouveau soin
        </Button>
      </div>

      <Card>
        {types.isError ? (
          <ErrorState error={types.error} onRetry={() => void types.refetch()} />
        ) : types.isPending ? (
          <Spinner />
        ) : types.data.length === 0 ? (
          <EmptyState icon={<Stethoscope />} title="Aucun soin pour le moment" />
        ) : (
          <ul aria-label="Soins" className="divide-y divide-border">
            {types.data.map((t) => (
              <li key={t.id} aria-label={t.label} className={cn('flex items-center gap-4 px-5 py-3', !t.isActive && 'opacity-60')}>
                <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: t.colorHex }} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{t.label}</p>
                    <span className="font-mono text-xs text-ink-subtle">{t.code}</span>
                    {t.doctorId === null && <Badge>Commun au cabinet</Badge>}
                    {!t.bookableOnline && <Badge tone="warning">Au cabinet uniquement</Badge>}
                    {!t.isActive && <Badge tone="danger">Désactivé</Badge>}
                  </div>
                  <p className="text-xs text-ink-muted">{t.durationMinutes} min</p>
                </div>
                <span className="font-medium tabular-nums">{formatPrice(t.defaultPriceCents)}</span>
                {canEdit(user, t) ? (
                  <Button size="sm" variant="ghost" aria-label={`Modifier ${t.label}`} onClick={() => setEditing(t)}>
                    <Pencil className="size-3.5" />
                  </Button>
                ) : (
                  <span className="w-9" />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing === 'new' ? 'Nouveau soin' : 'Modifier le soin'}
      >
        {editing === 'new' && <CreateServiceForm doctor={doctor} onDone={() => setEditing(null)} />}
        {editing !== null && editing !== 'new' && <EditServiceForm type={editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}

function CreateServiceForm({ doctor, onDone }: { doctor: DoctorDto; onDone: () => void }) {
  const api = useApi();
  const user = useCurrentUser();
  const invalidate = useInvalidateTypes();
  const create = useMutation({
    mutationFn: (body: CreateAppointmentTypeRequest) => api.post<AppointmentTypeDto>('/appointment-types', body),
    onSuccess: invalidate,
  });
  const form = useZodForm(CreateAppointmentTypeRequest, {
    defaultValues: {
      code: '',
      label: '',
      durationMinutes: 20,
      colorHex: '#0f766e',
      bookableOnline: true,
      defaultPriceCents: undefined,
      // Un médecin crée toujours pour lui-même (imposé par l'API) ; l'admin choisit.
      doctorId: doctor.id,
    },
  });
  const scopeOptions = [
    { value: doctor.id, label: `Propre à ${doctorName(doctor)}` },
    { value: '', label: 'Commun au cabinet (tous les médecins)' },
  ];
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await create.mutateAsync(values);
        onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <TextField name="label" label="Libellé" placeholder="ex. Consultation de suivi" hint={LABEL_HINT} required />
        <TextField
          name="code"
          label="Code"
          placeholder="ex. SUIVI"
          hint="Majuscules, chiffres, _"
          className="uppercase"
          maxLength={32}
          required
        />
      </div>
      <ServiceSharedFields />
      {user.role === 'admin' && <SelectField name="doctorId" label="Portée" options={scopeOptions} />}
      <FormActions onCancel={onDone} submitting={form.formState.isSubmitting} label="Créer le soin" />
    </Form>
  );
}

function EditServiceForm({ type, onDone }: { type: AppointmentTypeDto; onDone: () => void }) {
  const api = useApi();
  const invalidate = useInvalidateTypes();
  const update = useMutation({
    mutationFn: (body: UpdateAppointmentTypeRequest) => api.patch<AppointmentTypeDto>(`/appointment-types/${type.id}`, body),
    onSuccess: invalidate,
  });
  const form = useZodForm(UpdateAppointmentTypeRequest, {
    defaultValues: {
      label: type.label,
      durationMinutes: type.durationMinutes,
      colorHex: type.colorHex.toLowerCase(),
      bookableOnline: type.bookableOnline,
      defaultPriceCents: type.defaultPriceCents,
      isActive: type.isActive,
    },
  });
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        await update.mutateAsync(values);
        onDone();
      }}
    >
      <TextField name="label" label="Libellé" hint={LABEL_HINT} required />
      <ServiceSharedFields />
      <CheckboxField name="isActive" label="Actif" hint="Un soin désactivé n’est plus proposé ; l’historique est conservé." />
      <FormActions onCancel={onDone} submitting={form.formState.isSubmitting} label="Enregistrer" />
    </Form>
  );
}

function ServiceSharedFields() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <NumberField name="durationMinutes" label="Durée (min)" step={5} min={5} max={240} required />
        <MoneyField name="defaultPriceCents" label="Tarif" hint="0 si gratuit" />
        <ColorField name="colorHex" label="Couleur" />
      </div>
      <CheckboxField name="bookableOnline" label="Réservable depuis l’application" hint="Sinon, uniquement au cabinet ou par téléphone." />
    </>
  );
}

function FormActions({ onCancel, submitting, label }: { onCancel: () => void; submitting: boolean; label: string }) {
  return (
    <div className="flex justify-end gap-2 pt-2">
      <Button variant="secondary" onClick={onCancel}>
        Annuler
      </Button>
      <Button type="submit" loading={submitting}>
        {label}
      </Button>
    </div>
  );
}
