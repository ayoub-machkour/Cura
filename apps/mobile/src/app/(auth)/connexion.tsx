import { LoginRequest } from '@cura/shared';
import { useSession } from '@/lib/session';
import { Screen } from '@/ui/components';
import { Form, SubmitButton, TextField, useZodForm } from '@/ui/form';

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
        <TextField name="password" label="Mot de passe" secureTextEntry autoComplete="current-password" textContentType="password" />
        <SubmitButton form={form} title="Se connecter" onSubmit={(v) => signIn((api) => api.login(v.email, v.password))} />
      </Form>
    </Screen>
  );
}
