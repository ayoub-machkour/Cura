import { type AuthSessionResponse, LIMITS, Password } from '@cura/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut } from 'lucide-react';
import { z } from 'zod';
import { Form, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LogoMark } from '@/components/ui/logo';
import { SESSION_KEY, useApi } from '@/lib/api/provider';
import { LocaleProvider, useText } from '@/i18n';
import { useLogout } from './session';
import { authText } from './text';

/** Mot de passe actuel, nouveau (règles partagées) et confirmation. */
function useSchema() {
  const t = useText(authText);
  return z
    .object({ currentPassword: z.string().min(1).max(200), newPassword: Password, confirm: z.string() })
    .refine((v) => v.newPassword === v.confirm, { error: t.mismatch, path: ['confirm'] })
    .refine((v) => v.currentPassword !== v.newPassword, {
      error: 'Choisissez un mot de passe différent de l’actuel',
      path: ['newPassword'],
    });
}

/** Change le mot de passe : le serveur ouvre une nouvelle session (autres appareils déconnectés). */
export function useChangePassword() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) => api.post<AuthSessionResponse>('/me/password', body),
    onSuccess: ({ user }) => qc.setQueryData(SESSION_KEY, user),
  });
}

export function ChangePasswordForm({ temporary = false, onDone }: { temporary?: boolean; onDone?: () => void }) {
  const t = useText(authText);
  const change = useChangePassword();
  const form = useZodForm(useSchema(), { defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  return (
    <Form
      form={form}
      onSubmit={async ({ currentPassword, newPassword }) => {
        await change.mutateAsync({ currentPassword, newPassword });
        onDone?.();
      }}
    >
      <TextField
        name="currentPassword"
        label={temporary ? t.temporaryPassword : t.currentPassword}
        type="password"
        autoComplete="current-password"
        autoFocus
        required
      />
      <TextField
        name="newPassword"
        label={t.newPassword}
        hint={t.newPasswordHint}
        type="password"
        autoComplete="new-password"
        maxLength={LIMITS.password.max}
        required
      />
      <TextField name="confirm" label={t.confirmPassword} type="password" autoComplete="new-password" required />
      <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
        {t.savePassword}
      </Button>
    </Form>
  );
}

/**
 * Première connexion avec un mot de passe donné par le médecin (création du compte ou
 * réinitialisation) : la personne choisit le sien avant d'accéder au cabinet.
 */
export function ChoosePasswordPage({ name }: { name: string | null }) {
  return (
    <LocaleProvider>
      <ChoosePassword name={name} />
    </LocaleProvider>
  );
}

function ChoosePassword({ name }: { name: string | null }) {
  const t = useText(authText);
  const logout = useLogout();
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <LogoMark className="mx-auto mb-3 size-12" />
          <h1 className="flex items-center justify-center gap-2 text-xl font-semibold">
            <KeyRound className="size-5 text-primary" aria-hidden />
            {t.choosePassword}
          </h1>
          {name && <p className="mt-1 font-medium">{name}</p>}
          <p className="mt-2 text-ink-muted">{t.choosePasswordIntro}</p>
        </div>
        <Card className="p-6">
          <ChangePasswordForm temporary />
        </Card>
        <button
          type="button"
          onClick={() => logout.mutate()}
          className="mx-auto mt-4 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-ink-muted hover:text-ink"
        >
          <LogOut className="size-4 rtl:rotate-180" aria-hidden />
          {t.signOut}
        </button>
      </div>
    </div>
  );
}
