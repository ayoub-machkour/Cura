import { LoginRequest } from '@cura/shared';
import { useSession } from '@/lib/session';
import { Screen } from '@/ui/components';
import { Form, PasswordField, SubmitButton, TextField, useZodForm } from '@/ui/form';

export default function Login() {
  const { signIn } = useSession();
  const form = useZodForm(LoginRequest, { defaultValues: { email: '', password: '' } });
  return (
    <Screen>
      <Form form={form}>
        <TextField
          name="email"
          label="Email"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <PasswordField name="password" label="Mot de passe" />
        <SubmitButton form={form} title="Se connecter" onSubmit={(v) => signIn((api) => api.login(v.email, v.password))} />
      </Form>
    </Screen>
  );
}
