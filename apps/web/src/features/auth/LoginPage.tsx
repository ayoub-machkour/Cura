import { LoginRequest } from '@cura/shared';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Form, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { isStaff, useLogin, useSession } from './session';
import { LogoMark } from '@/components/ui/logo';
import { LanguageSwitcher } from '@/components/ui/language-switcher';
import { LocaleProvider, useText } from '@/i18n';
import { Alert } from '@/components/ui/alert';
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
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <LogoMark className="mx-auto mb-3 size-12" />
          <h1 className="text-xl font-semibold">{t.app}</h1>
          <p className="mt-1 text-ink-muted">{t.staffSignIn}</p>
        </div>
        {installedEmail && (
          <Alert tone="success" className="mb-4">
            {t.installed}
          </Alert>
        )}
        <Card className="p-6">
          <Form
            form={form}
            onSubmit={async (values) => {
              await login.mutateAsync(values);
              // Juste après l'installation : le médecin commence par les premiers pas.
              void navigate(installedEmail ? '/premiers-pas' : from, { replace: true });
            }}
          >
            <TextField name="email" label={t.email} type="email" autoComplete="username" autoFocus={!installedEmail} required />
            <TextField
              name="password"
              label={t.password}
              type="password"
              autoComplete="current-password"
              autoFocus={!!installedEmail}
              required
            />
            <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
              {t.signIn}
            </Button>
          </Form>
        </Card>
        <div className="mx-auto mt-4 w-48">
          <LanguageSwitcher />
        </div>
      </div>
    </div>
  );
}
