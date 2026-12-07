import { ForgotPasswordRequest } from '@cura/shared';
import { useState } from 'react';
import { useT } from '@/i18n';
import { useApi } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { Form, SubmitButton, TextField, useZodForm } from '@/ui/form';

/**
 * Mot de passe oublié : un lien part par email (valable 30 minutes) ; il ouvre la page du cabinet
 * où l'on choisit le nouveau mot de passe, puis on revient se connecter ici. Même message que le
 * compte existe ou non : on ne révèle pas qui a un compte.
 */
export default function ForgotPassword() {
  const api = useApi();
  const t = useT();
  const [sent, setSent] = useState(false);
  const form = useZodForm(ForgotPasswordRequest, { defaultValues: { email: '' } });
  return (
    <Screen>
      {sent ? (
        <Banner tone="success" title={t.auth.linkSentTitle} message={t.auth.linkSentText} />
      ) : (
        <>
          <Banner message={t.auth.forgotIntro} />
          <Form form={form}>
            <TextField
              name="email"
              label={t.auth.email}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
            />
            <SubmitButton
              form={form}
              title={t.auth.sendLink}
              onSubmit={async (v) => {
                await api.post('/auth/password/forgot', v);
                setSent(true);
              }}
            />
          </Form>
        </>
      )}
    </Screen>
  );
}
