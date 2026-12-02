import { ClaimAccountRequest } from '@cura/shared';
import { useSession } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { DateField, Form, SubmitButton, TextField, useZodForm } from '@/ui/form';

/** Activation avec le code remis au cabinet : le patient retrouve aussitôt tout son historique. */
export default function Activation() {
  const { signIn } = useSession();
  const form = useZodForm(ClaimAccountRequest, { defaultValues: { code: '', birthDate: '', email: '', password: '' } });
  return (
    <Screen>
      <Banner message="Saisissez le code remis par le secrétariat et votre date de naissance : vous retrouverez vos rendez-vous et votre dossier." />
      <Form form={form}>
        <TextField name="code" label="Code d’activation" placeholder="XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} />
        <DateField name="birthDate" label="Date de naissance" />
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
        <SubmitButton form={form} title="Activer mon compte" onSubmit={(v) => signIn((api) => api.claim(v))} />
      </Form>
    </Screen>
  );
}
