import { ClaimAccountRequest } from '@cura/shared';
import { useT } from '@/i18n';
import { useSession } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { DateField, Form, PasswordField, SubmitButton, TextField, useZodForm } from '@/ui/form';

/** Activation avec le code remis au cabinet : le patient retrouve aussitôt tout son historique. */
export default function Activation() {
  const { signIn } = useSession();
  const t = useT();
  const form = useZodForm(ClaimAccountRequest, { defaultValues: { code: '', birthDate: '', email: '', password: '' } });
  return (
    <Screen>
      <Banner message={t.auth.activationBanner} />
      <Form form={form}>
        <TextField name="code" label={t.auth.activationCode} placeholder="XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} />
        <DateField name="birthDate" label={t.auth.birthDate} />
        <TextField
          name="email"
          label={t.auth.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <PasswordField name="password" label={t.auth.password} hint={t.auth.passwordHint} isNew />
        <SubmitButton form={form} title={t.auth.activate} onSubmit={(v) => signIn((api) => api.claim(v))} />
      </Form>
    </Screen>
  );
}
