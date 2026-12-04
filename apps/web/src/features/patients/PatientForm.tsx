import { CreatePatientRequest, type PatientDto, sexOptionsFor } from '@cura/shared';
import { Form, PhoneField, SelectField, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { useCreatePatient } from './api';
import { useLocale, useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { patientText } from './text';

/** Champs d'un dossier patient : partagés par la création et la modification. */
export function PatientFields() {
  const t = useText(patientText);
  const tc = useText(commonText);
  const locale = useLocale();
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="firstName" label={t.firstName} autoComplete="off" required />
        <TextField name="lastName" label={t.lastName} autoComplete="off" required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="birthDate" label={t.birthDate} type="date" required />
        <SelectField name="sex" label={t.sex} options={sexOptionsFor(locale)} placeholder={t.unspecified} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <PhoneField name="phone" label={t.phone} required />
        <TextField name="email" label={t.email} type="email" autoComplete="off" hint={t.emailHint} />
      </div>
      <TextField name="nationalId" label={t.nationalId} autoComplete="off" hint={tc.optional} />
    </>
  );
}

/** Nouveau dossier patient (accueil). Valide exactement comme l'API (schéma partagé). */
export function CreatePatientForm({
  onCreated,
  onCancel,
  initialName,
}: {
  onCreated: (p: PatientDto) => void;
  onCancel?: () => void;
  initialName?: string;
}) {
  const create = useCreatePatient();
  const t = useText(patientText);
  const tc = useText(commonText);
  const [lastName = '', ...first] = (initialName ?? '').trim().split(/\s+/);
  const form = useZodForm(CreatePatientRequest, {
    defaultValues: { firstName: first.join(' '), lastName, birthDate: '', phone: '', email: '', nationalId: '', sex: undefined },
  });
  return (
    <Form form={form} onSubmit={async (values) => onCreated(await create.mutateAsync(values))}>
      <PatientFields />
      <div className="flex justify-end gap-2 pt-2">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            {tc.cancel}
          </Button>
        )}
        <Button type="submit" loading={form.formState.isSubmitting}>
          {t.create}
        </Button>
      </div>
    </Form>
  );
}
