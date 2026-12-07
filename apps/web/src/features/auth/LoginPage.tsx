import { type LoginCodeChallenge, LoginRequest, VerifyLoginCodeRequest } from '@cura/shared';
import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { CheckboxField, Form, PasswordField, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { isStaff, type StaffUser, useLogin, useResendLoginCode, useSession, useVerifyLoginCode } from './session';
import { landingFor } from '@/app/navigation';
import { LocaleProvider, useText } from '@/i18n';
import { Alert } from '@/components/ui/alert';
import { errorMessage } from '@/components/ui/feedback';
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
  const [challenge, setChallenge] = useState<LoginCodeChallenge | null>(null);
  // Message de bienvenue sur la première page (voir AppShell).
  const done = (user: StaffUser) => void navigate(landingFor(user, from), { replace: true, state: { welcome: true } });

  // La session s'ouvre pendant la connexion : ce renvoi part souvent avant `done`, il porte donc aussi la bienvenue.
  if (isStaff(session.data) && !challenge) return <Navigate to={landingFor(session.data, from)} replace state={{ welcome: true }} />;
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
        {challenge ? (
          <CodeStep
            challenge={challenge}
            onDone={done}
            onRestart={() => {
              setChallenge(null);
              form.reset({ email: '', password: '' });
            }}
          />
        ) : (
          <Form
            form={form}
            onSubmit={async (values) => {
              const result = await login.mutateAsync(values);
              if ('challenge' in result) setChallenge(result.challenge);
              else done(result.user);
            }}
          >
            <TextField name="email" label={t.email} type="email" autoComplete="username" autoFocus={!installedEmail} required />
            <PasswordField name="password" label={t.password} autoComplete="current-password" autoFocus={!!installedEmail} required />
            <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
              {t.signIn}
            </Button>
          </Form>
        )}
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

/** Étape 2 : le code envoyé par email (personnel), et l'option « ordinateur de confiance ». */
function CodeStep({
  challenge,
  onDone,
  onRestart,
}: {
  challenge: LoginCodeChallenge;
  onDone: (user: StaffUser) => void;
  onRestart: () => void;
}) {
  const t = useText(authText);
  const verify = useVerifyLoginCode();
  const resend = useResendLoginCode();
  const [resent, setResent] = useState(false);
  const form = useZodForm(VerifyLoginCodeRequest, { defaultValues: { challengeId: challenge.challengeId, code: '', trustDevice: false } });
  // Adresse en lettres latines dans une phrase en darija : isolée pour garder l'ordre de lecture.
  const intro = t.codeIntro.replace('{email}', `\u2068${challenge.emailHint}\u2069`);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{t.codeTitle}</h2>
        <p className="mt-1 text-sm text-ink-muted">{intro}</p>
      </div>
      {resent && <Alert tone="success">{t.codeResent}</Alert>}
      {resend.isError && <Alert tone="danger">{errorMessage(resend.error)}</Alert>}
      <Form
        form={form}
        onSubmit={async (values) => {
          onDone(await verify.mutateAsync(values));
        }}
      >
        <TextField
          name="code"
          label={t.code}
          hint={t.codeHint}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          autoFocus
          required
        />
        <CheckboxField name="trustDevice" label={t.trustDevice} hint={t.trustDeviceHint} />
        <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
          {t.verifyCode}
        </Button>
      </Form>
      <div className="flex flex-wrap justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={resend.isPending}
          onClick={() => {
            setResent(false);
            resend.mutate(challenge.challengeId, { onSuccess: () => setResent(true) });
          }}
        >
          {t.resendCode}
        </Button>
        <Button variant="ghost" size="sm" onClick={onRestart}>
          {t.otherAccount}
        </Button>
      </div>
    </div>
  );
}
