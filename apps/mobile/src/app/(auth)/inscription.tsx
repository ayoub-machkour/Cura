import { RegisterPatientRequest, sexOptionsFor } from '@cura/shared';
import { useLocale, useT } from '@/i18n';
import { useSession } from '@/lib/session';
import { Banner, Screen } from '@/ui/components';
import { ChoiceField, DateField, Form, PasswordField, PhoneField, SubmitButton, TextField, useZodForm } from '@/ui/form';

/**
 * Inscription libre, sans code : si le patient était déjà suivi au cabinet, son dossier est
 * rapproché par le secrétariat (nom et date de naissance, ou CIN) et son historique apparaît ensuite.
 */
export default function Register() {
  const { signIn } = useSession();
  const t = useT();
  const locale = useLocale();
  const form = useZodForm(RegisterPatientRequest, {
    defaultValues: { firstName: '', lastName: '', birthDate: '', phone: '', email: '', password: '', nationalId: '' },
  });
  return (
    <Screen>
      <Banner message={t.auth.registerBanner} />
      <Form form={form}>
        <TextField name="firstName" label={t.auth.firstName} autoComplete="given-name" textContentType="givenName" />
        <TextField name="lastName" label={t.auth.lastName} autoComplete="family-name" textContentType="familyName" />
        <DateField name="birthDate" label={t.auth.birthDate} />
        <ChoiceField name="sex" label={t.auth.sex} options={sexOptionsFor(locale)} />
        <TextField
          name="nationalId"
          label={t.auth.nationalId}
          autoCapitalize="characters"
          autoComplete="off"
          hint={t.auth.nationalIdHint}
        />
        <PhoneField name="phone" label={t.auth.phone} />
        <TextField
          name="email"
          label={t.auth.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <PasswordField name="password" label={t.auth.password} hint={t.auth.passwordHint} isNew />
        <SubmitButton form={form} title={t.auth.createAccount} onSubmit={(v) => signIn((api) => api.register(v))} />
      </Form>
    </Screen>
  );
}
