import { LoginRequest } from '@cura/shared';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Form, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { isStaff, useLogin, useSession } from './session';
import { LogoMark } from '@/components/ui/logo';

export function LoginPage() {
  const session = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const form = useZodForm(LoginRequest, { defaultValues: { email: '', password: '' } });

  if (isStaff(session.data)) return <Navigate to={from} replace />;

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <LogoMark className="mx-auto mb-3 size-12" />
          <h1 className="text-xl font-semibold">Cura Cabinet</h1>
          <p className="mt-1 text-ink-muted">Connexion du personnel</p>
        </div>
        <Card className="p-6">
          <Form
            form={form}
            onSubmit={async (values) => {
              await login.mutateAsync(values);
              void navigate(from, { replace: true });
            }}
          >
            <TextField name="email" label="Email" type="email" autoComplete="username" autoFocus required />
            <TextField name="password" label="Mot de passe" type="password" autoComplete="current-password" required />
            <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
              Se connecter
            </Button>
          </Form>
        </Card>
      </div>
    </div>
  );
}
