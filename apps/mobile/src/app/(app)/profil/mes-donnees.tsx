import { ACCOUNT_DELETION_DAYS, formatDayLong, RequestAccountDeletion } from '@cura/shared';
import { useState } from 'react';
import { exportMyData, useCancelDeletion, useDeletionStatus, useRequestDeletion } from '@/features/privacy/api';
import { useT } from '@/i18n';
import { useApi } from '@/lib/session';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Form, PasswordField, SubmitButton, useZodForm } from '@/ui/form';

const TZ = 'Africa/Casablanca';

/**
 * Mes données : télécharger tout ce que l'application garde (moi et mes proches), et demander la
 * suppression du compte. Jamais immédiate : mot de passe redemandé, puis un délai pendant lequel
 * tout reste utilisable et la demande s'annule d'un geste (téléphone prêté à un enfant, appui par erreur).
 */
export default function MyData() {
  const t = useT();
  const api = useApi();
  const status = useDeletionStatus();
  const cancel = useCancelDeletion();
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [asking, setAsking] = useState(false);

  if (status.isPending) return <Loading />;
  const pending = status.data?.pending ?? null;

  return (
    <Screen>
      {status.isError && <Banner tone="danger" message={errorText(status.error)} />}
      {message && <Banner tone={message.tone} message={message.text} />}

      {pending && (
        <Card>
          <Banner tone="warning" title={t.privacy.pendingTitle} message={t.privacy.pending(formatDayLong(pending.dueAt, TZ))} />
          <AppText variant="small">{t.privacy.recordStays}</AppText>
          <Button
            title={t.privacy.cancel}
            loading={cancel.isPending}
            onPress={() =>
              cancel.mutate(undefined, {
                onSuccess: () => setMessage({ tone: 'success', text: t.privacy.cancelled }),
                onError: (err) => setMessage({ tone: 'danger', text: errorText(err) }),
              })
            }
          />
        </Card>
      )}

      <Card>
        <AppText variant="label">{t.privacy.exportTitle}</AppText>
        <AppText variant="muted">{t.privacy.exportHint}</AppText>
        <Button
          title={t.privacy.exportButton}
          variant="secondary"
          loading={exporting}
          onPress={() => {
            setExporting(true);
            setMessage(null);
            exportMyData(api, t.privacy.exportTitle)
              .then(() => setMessage({ tone: 'success', text: t.privacy.exported }))
              .catch((err: unknown) => setMessage({ tone: 'danger', text: errorText(err) }))
              .finally(() => setExporting(false));
          }}
        />
      </Card>

      {!pending && (
        <Card>
          <AppText variant="label">{t.privacy.deleteTitle}</AppText>
          <AppText variant="muted">{t.privacy.deleteHint(ACCOUNT_DELETION_DAYS)}</AppText>
          <AppText variant="small">{t.privacy.recordStays}</AppText>
          {asking ? (
            <AskDeletion onDone={() => setAsking(false)} />
          ) : (
            <Button
              title={t.privacy.deleteStart}
              variant="ghost"
              onPress={() => {
                setMessage(null);
                setAsking(true);
              }}
            />
          )}
        </Card>
      )}
    </Screen>
  );
}

/** Le mot de passe est redemandé : un enfant qui joue avec le téléphone ne peut pas lancer la suppression. */
function AskDeletion({ onDone }: { onDone: () => void }) {
  const t = useT();
  const request = useRequestDeletion();
  const form = useZodForm(RequestAccountDeletion, { defaultValues: { password: '' } });
  return (
    <Form form={form}>
      <PasswordField name="password" label={t.privacy.passwordLabel} />
      <SubmitButton
        form={form}
        title={t.privacy.deleteConfirm}
        onSubmit={async (v) => {
          await request.mutateAsync(v.password);
          onDone();
        }}
      />
      <Button title={t.common.cancel} variant="ghost" onPress={onDone} />
    </Form>
  );
}
