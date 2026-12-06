import { ClaimAccountRequest } from '@cura/shared';
import { useT } from '@/i18n';
import { useSession } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { DateField, Form, InvitationCodeField, PasswordField, SubmitButton, TextField, useZodForm } from '@/ui/form';

/** Activation avec le code remis au cabinet : le patient retrouve aussitôt tout son historique. */
export default function Activation() {
  const { signIn } = useSession();
  const t = useT();
  const form = useZodForm(ClaimAccountRequest, { defaultValues: { code: '', birthDate: '', email: '', password: '' } });
  return (
    <Screen>
      <Banner message={t.auth.activationBanner} />
      <Form form={form}>
        <InvitationCodeField name="code" label={t.auth.activationCode} />
        <DateField name="birthDate" label={t.auth.birthDate} />
        <TextField
          name="email"
          label={t.auth.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <PasswordField name="password" label={t.auth.choosePassword} hint={t.auth.choosePasswordHint} isNew />
        <SubmitButton form={form} title={t.auth.activate} onSubmit={(v) => signIn((api) => api.claim(v))} />
      </Form>
    </Screen>
  );
}
