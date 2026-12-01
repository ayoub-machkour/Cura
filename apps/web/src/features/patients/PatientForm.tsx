import { CreatePatientRequest, type PatientDto, SEXES } from '@cura/shared';
import { Form, PhoneField, SelectField, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { useCreatePatient } from './api';

export const SEX_OPTIONS = SEXES.map((value) => ({ value, label: { F: 'Femme', M: 'Homme', X: 'Autre' }[value] }));

/** Champs d'un dossier patient : partagés par la création et la modification. */
export function PatientFields() {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="firstName" label="Prénom" autoComplete="off" required />
        <TextField name="lastName" label="Nom" autoComplete="off" required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="birthDate" label="Date de naissance" type="date" required />
        <SelectField name="sex" label="Sexe" options={SEX_OPTIONS} placeholder="Non précisé" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <PhoneField name="phone" label="Téléphone" required />
        <TextField name="email" label="Email" type="email" autoComplete="off" hint="Facultatif : rappels de rendez-vous par email" />
      </div>
      <TextField name="nationalId" label="N° CIN" autoComplete="off" hint="Facultatif" />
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
            Annuler
          </Button>
        )}
        <Button type="submit" loading={form.formState.isSubmitting}>
          Créer le dossier
        </Button>
      </div>
    </Form>
  );
}
