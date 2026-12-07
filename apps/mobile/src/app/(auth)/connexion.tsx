import { LoginRequest } from '@cura/shared';
import { useT } from '@/i18n';
import { useSession } from '@/lib/session';
import { router } from 'expo-router';
import { Button, Screen } from '@/ui/components';
import { Form, PasswordField, SubmitButton, TextField, useZodForm } from '@/ui/form';

export default function Login() {
  const { signIn } = useSession();
  const t = useT();
  const form = useZodForm(LoginRequest, { defaultValues: { email: '', password: '' } });
  return (
    <Screen>
      <Form form={form}>
        <TextField
          name="email"
          label={t.auth.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <PasswordField name="password" label={t.auth.password} />
        <SubmitButton form={form} title={t.auth.signIn} onSubmit={(v) => signIn((api) => api.login(v.email, v.password))} />
      </Form>
      <Button variant="ghost" title={t.auth.forgotPassword} onPress={() => router.push('/mot-de-passe')} />
    </Screen>
  );
}
