import { LoginRequest } from '@cura/shared';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { Form, PasswordField, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { isStaff, useLogin, useSession } from './session';
import { LocaleProvider, useText } from '@/i18n';
import { Alert } from '@/components/ui/alert';
import { AuthLayout } from './AuthLayout';
import { useSetupStatus } from './SetupPage';
import { authText } from './text';

/** Connexion : dans la langue choisie sur ce poste (darija possible avant même de se connecter). */
export function LoginPage() {
  return (
    <LocaleProvider>
      <Login />
    </LocaleProvider>
  );
}

function Login() {
  const t = useText(authText);
  const session = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const state = useLocation().state as { from?: string; installedEmail?: string } | null;
  const from = state?.from ?? '/';
  const installedEmail = state?.installedEmail;
  const setup = useSetupStatus();
  const form = useZodForm(LoginRequest, { defaultValues: { email: installedEmail ?? '', password: '' } });

  if (isStaff(session.data)) return <Navigate to={from} replace />;
  // Premier lancement : rien n'est installé, aucun compte n'existe encore.
  if (setup.data?.installed === false) return <Navigate to="/installation" replace />;

  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{t.welcome}</h1>
      <p className="mt-1 mb-6 text-ink-muted">{t.staffWho}</p>
      {installedEmail && (
        <Alert tone="success" className="mb-4">
          {t.installed}
        </Alert>
      )}
      <Card className="p-6 shadow-sm">
        <Form
          form={form}
          onSubmit={async (values) => {
            await login.mutateAsync(values);
            // Juste après l'installation : le médecin commence par les premiers pas.
            void navigate(installedEmail ? '/premiers-pas' : from, { replace: true });
          }}
        >
          <TextField name="email" label={t.email} type="email" autoComplete="username" autoFocus={!installedEmail} required />
          <PasswordField name="password" label={t.password} autoComplete="current-password" autoFocus={!!installedEmail} required />
          <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
            {t.signIn}
          </Button>
        </Form>
      </Card>
      <div className="mt-6 space-y-3 text-sm">
        <div>
          <p className="font-medium">{t.forgotTitle}</p>
          <p className="text-ink-muted">{t.forgotText}</p>
          <Link to="/mot-de-passe-oublie" className="font-medium text-primary underline underline-offset-2">
            {t.forgotLink}
          </Link>
        </div>
        <p className="text-ink-muted">{t.patientNote}</p>
      </div>
    </AuthLayout>
  );
}
