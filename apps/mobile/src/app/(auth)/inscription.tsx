import { RegisterPatientRequest, SEX_OPTIONS } from '@cura/shared';
import { useSession } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { ChoiceField, DateField, Form, PasswordField, PhoneField, SubmitButton, TextField, useZodForm } from '@/ui/form';

/**
 * Inscription libre, sans code : si le patient était déjà suivi au cabinet, son dossier est
 * rapproché par le secrétariat (nom et date de naissance, ou CIN) et son historique apparaît ensuite.
 */
export default function Register() {
  const { signIn } = useSession();
  const form = useZodForm(RegisterPatientRequest, {
    defaultValues: { firstName: '', lastName: '', birthDate: '', phone: '', email: '', password: '', nationalId: '' },
  });
  return (
    <Screen>
      <Banner message="Déjà suivi au cabinet ? Inscrivez-vous normalement : votre dossier sera retrouvé." />
      <Form form={form}>
        <TextField name="firstName" label="Prénom" autoComplete="given-name" textContentType="givenName" />
        <TextField name="lastName" label="Nom" autoComplete="family-name" textContentType="familyName" />
        <DateField name="birthDate" label="Date de naissance" />
        <ChoiceField name="sex" label="Sexe" options={SEX_OPTIONS} />
        <TextField
          name="nationalId"
          label="N° CIN"
          autoCapitalize="characters"
          autoComplete="off"
          hint="Facultatif. Aide le cabinet à retrouver votre dossier."
        />
        <PhoneField name="phone" label="Téléphone" />
        <TextField
          name="email"
          label="Email"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <PasswordField
          name="password"
          label="Mot de passe"
          hint="12 caractères minimum. Votre téléphone peut en proposer un et le retenir."
          isNew
        />
        <SubmitButton form={form} title="Créer mon compte" onSubmit={(v) => signIn((api) => api.register(v))} />
      </Form>
    </Screen>
  );
}
