import { RegisterPatientRequest } from '@cura/shared';
import { useSession } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { DateField, Form, PhoneField, SubmitButton, TextField, useZodForm } from '@/ui/form';

/**
 * Inscription libre, sans code : si le patient était déjà suivi au cabinet, son dossier est
 * rapproché par le secrétariat et son historique apparaît ensuite dans l'application.
 */
export default function Register() {
  const { signIn } = useSession();
  const form = useZodForm(RegisterPatientRequest, {
    defaultValues: { firstName: '', lastName: '', birthDate: '', phone: '', email: '', password: '' },
  });
  return (
    <Screen>
      <Banner message="Déjà suivi au cabinet ? Inscrivez-vous normalement : votre dossier sera retrouvé." />
      <Form form={form}>
        <TextField name="firstName" label="Prénom" autoComplete="given-name" textContentType="givenName" />
        <TextField name="lastName" label="Nom" autoComplete="family-name" textContentType="familyName" />
        <DateField name="birthDate" label="Date de naissance" />
        <PhoneField name="phone" label="Téléphone" />
        <TextField
          name="email"
          label="Email"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <TextField
          name="password"
          label="Mot de passe"
          hint="12 caractères minimum"
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <SubmitButton form={form} title="Créer mon compte" onSubmit={(v) => signIn((api) => api.register(v))} />
      </Form>
    </Screen>
  );
}
