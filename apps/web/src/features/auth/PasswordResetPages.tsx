/**
 * Mot de passe oublié (personnel et patients) :
 * - /mot-de-passe-oublie : l'email du compte, puis « email envoyé, si ce compte existe » (on ne
 *   révèle jamais qui a un compte) ;
 * - /mot-de-passe/nouveau#jeton : lien reçu par email, nouveau mot de passe. Le jeton est après
 *   « # » : il ne part jamais dans les journaux du serveur web.
 * Langue : celle du poste, ou celle du lien (`?lang=ar` pour un patient en darija).
 */
import { ForgotPasswordRequest, isLocale, LIMITS, type Locale, Password } from '@cura/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Form, PasswordField, TextField, useZodForm } from '@/components/form/form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LocaleProvider, useText } from '@/i18n';
import { ApiError } from '@/lib/api/client';
import { useApi } from '@/lib/api/provider';
import { AuthLayout } from './AuthLayout';
import { authText } from './text';

function useLinkLocale(): Locale | undefined {
  const lang = useSearchParams()[0].get('lang');
  return isLocale(lang) ? lang : undefined;
}

const linkClass = 'font-medium text-primary underline underline-offset-2';

export function ForgotPasswordPage() {
  return (
    <LocaleProvider locale={useLinkLocale()}>
      <Forgot />
    </LocaleProvider>
  );
}

function Forgot() {
  const t = useText(authText);
  const api = useApi();
  const [sent, setSent] = useState(false);
  const send = useMutation({ mutationFn: (body: ForgotPasswordRequest) => api.post<void>('/auth/password/forgot', body) });
  const form = useZodForm(ForgotPasswordRequest, { defaultValues: { email: '' } });
  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{t.forgotPageTitle}</h1>
      <p className="mt-1 mb-6 text-ink-muted">{t.forgotPageIntro}</p>
      <Card className="p-6 shadow-sm">
        {sent ? (
          <Alert tone="success" title={t.linkSentTitle}>
            {t.linkSentText}
          </Alert>
        ) : (
          <Form
            form={form}
            onSubmit={async (values) => {
              await send.mutateAsync(values);
              setSent(true);
            }}
          >
            <TextField name="email" label={t.email} type="email" autoComplete="username" autoFocus required />
            <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
              {t.sendLink}
            </Button>
          </Form>
        )}
      </Card>
      <p className="mt-6 text-sm">
        <Link to="/connexion" className={linkClass}>
          {t.backToLogin}
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  return (
    <LocaleProvider locale={useLinkLocale()}>
      <Reset />
    </LocaleProvider>
  );
}

function useResetSchema() {
  const t = useText(authText);
  return z.object({ newPassword: Password, confirm: z.string() }).refine((v) => v.newPassword === v.confirm, {
    error: t.mismatch,
    path: ['confirm'],
  });
}

function Reset() {
  const t = useText(authText);
  const api = useApi();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Lu une fois puis retiré de la barre d'adresse (capture d'écran, historique partagé).
  const location = useLocation();
  const [token] = useState(() => location.hash.slice(1));
  useEffect(() => {
    if (location.hash) void navigate({ pathname: location.pathname, search: location.search }, { replace: true });
    // Une seule fois, à l'ouverture du lien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [state, setState] = useState<'form' | 'done' | 'invalid' | 'expired'>(token.length >= 32 ? 'form' : 'invalid');
  const reset = useMutation({
    mutationFn: (body: { token: string; newPassword: string }) => api.post<void>('/auth/password/reset', body),
  });
  const form = useZodForm(useResetSchema(), { defaultValues: { newPassword: '', confirm: '' } });
  const forgotHref = params.get('lang') === 'ar' ? '/mot-de-passe-oublie?lang=ar' : '/mot-de-passe-oublie';

  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{t.resetTitle}</h1>
      {state === 'form' && <p className="mt-1 mb-6 text-ink-muted">{t.resetIntro}</p>}
      <Card className="mt-6 p-6 shadow-sm">
        {state === 'done' ? (
          <div className="space-y-4">
            <Alert tone="success">{t.resetDone}</Alert>
            <p className="text-sm">{t.resetDonePatient}</p>
            <p className="text-sm">{t.resetDoneStaff}</p>
            <Button size="lg" className="w-full" onClick={() => void navigate('/connexion')}>
              {t.goToLogin}
            </Button>
          </div>
        ) : state === 'invalid' || state === 'expired' ? (
          <div className="space-y-4">
            <Alert tone="danger">{state === 'expired' ? t.resetExpired : t.resetMissing}</Alert>
            <Button size="lg" className="w-full" onClick={() => void navigate(forgotHref)}>
              {t.requestNewLink}
            </Button>
          </div>
        ) : (
          <Form
            form={form}
            onSubmit={async ({ newPassword }) => {
              try {
                await reset.mutateAsync({ token, newPassword });
                setState('done');
              } catch (err) {
                if (err instanceof ApiError && err.code === 'RESET_LINK_INVALID') setState('expired');
                else throw err;
              }
            }}
          >
            <PasswordField
              name="newPassword"
              label={t.newPassword}
              hint={t.newPasswordHint}
              autoComplete="new-password"
              maxLength={LIMITS.password.max}
              autoFocus
              required
            />
            <PasswordField name="confirm" label={t.confirmPassword} autoComplete="new-password" required />
            <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
              {t.savePassword}
            </Button>
          </Form>
        )}
      </Card>
    </AuthLayout>
  );
}
