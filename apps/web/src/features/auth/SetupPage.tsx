import { LIMITS, SetupRequest, type SetupStatusDto } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { Navigate } from 'react-router';
import { Form, PasswordField, PhoneField, TextField, useZodForm } from '@/components/form/form';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Spinner } from '@/components/ui/feedback';
import { LocaleProvider, useText } from '@/i18n';
import { useApi } from '@/lib/api/provider';
import { AuthLayout } from './AuthLayout';
import { authText } from './text';

export const SETUP_STATUS_KEY = ['setup-status'] as const;

/** Le cabinet est-il installé ? (sans compte ; l'écran de connexion mène à l'installation sinon). */
export function useSetupStatus() {
  const api = useApi();
  return useQuery({ queryKey: SETUP_STATUS_KEY, queryFn: () => api.get<SetupStatusDto>('/setup/status'), staleTime: Infinity });
}

/** Premier lancement : le cabinet et son médecin titulaire, avec le code affiché par le serveur. */
export function SetupPage() {
  return (
    <LocaleProvider>
      <Setup />
    </LocaleProvider>
  );
}

function Setup() {
  const t = useText(authText);
  const api = useApi();
  const qc = useQueryClient();
  /** Email du médecin qui vient d'être créé : prérempli à la connexion. */
  const installedEmail = useRef<string | null>(null);
  const status = useSetupStatus();
  const install = useMutation({ mutationFn: (body: SetupRequest) => api.post<SetupStatusDto>('/setup', body) });
  const form = useZodForm(SetupRequest, {
    defaultValues: {
      setupCode: '',
      practice: { name: '', address: '', city: '', phone: '' },
      doctor: {
        firstName: '',
        lastName: '',
        specialty: '',
        registrationNumber: '',
        timezone: 'Africa/Casablanca',
        email: '',
        password: '',
      },
    },
  });

  if (status.isPending) return <Spinner label={t.opening} className="mt-24" />;
  // Installé à l'instant (ou déjà, ou entre-temps sur un autre poste) : place à la connexion.
  if (status.data?.installed) {
    return <Navigate to="/connexion" replace state={installedEmail.current ? { installedEmail: installedEmail.current } : undefined} />;
  }

  return (
    <AuthLayout wide>
      <div className="py-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t.setupTitle}</h1>
        <p className="mt-1 mb-6 text-ink-muted">{t.setupIntro}</p>
        <Card className="p-6 shadow-sm">
          <Form
            form={form}
            onSubmit={async (values) => {
              await install.mutateAsync(values);
              installedEmail.current = values.doctor.email;
              qc.setQueryData<SetupStatusDto>(SETUP_STATUS_KEY, { installed: true });
            }}
          >
            <TextField
              name="setupCode"
              label={t.setupCode}
              hint={t.setupCodeHint}
              autoComplete="off"
              spellCheck={false}
              className="font-mono uppercase"
              maxLength={LIMITS.setupCode.max}
              autoFocus
              required
            />

            <fieldset className="space-y-4">
              <legend className="mb-2 font-medium">{t.setupPractice}</legend>
              <TextField
                name="practice.name"
                label={t.practiceName}
                hint={t.practiceNameHint}
                maxLength={LIMITS.practiceName.max}
                required
              />
              <TextField name="practice.address" label={t.address} maxLength={LIMITS.cabinetAddress.max} />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="practice.city" label={t.city} maxLength={LIMITS.cabinetCity.max} />
                <PhoneField name="practice.phone" label={t.phone} />
              </div>
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="mb-2 font-medium">{t.setupDoctor}</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="doctor.firstName" label={t.firstName} autoComplete="given-name" required />
                <TextField name="doctor.lastName" label={t.lastName} autoComplete="family-name" required />
                <TextField name="doctor.specialty" label={t.specialty} required />
                <TextField name="doctor.registrationNumber" label={t.registrationNumber} hint={t.registrationNumberHint} required />
              </div>
              <TextField name="doctor.email" label={t.email} type="email" autoComplete="username" required />
              <PasswordField name="doctor.password" label={t.password} hint={t.choosePasswordHint} autoComplete="new-password" required />
            </fieldset>

            <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
              {t.install}
            </Button>
          </Form>
        </Card>
      </div>
    </AuthLayout>
  );
}
