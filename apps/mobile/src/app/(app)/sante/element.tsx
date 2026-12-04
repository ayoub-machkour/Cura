import { CONDITION_STATUSES, FAMILY_RELATIVES, HealthEntryKind, HealthEntryRequest, labelsFor } from '@cura/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';
import { useHealthProfile, useRemoveEntry, useSaveEntry } from '@/features/health/api';
import { useLocale, useT } from '@/i18n';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { ChoiceField, Form, NumberField, SubmitButton, TextField, useZodForm } from '@/ui/form';

type Params = { patientId: string; who: string; self?: string; kind: string; entryId?: string };

/** Ajout ou modification d'un élément du profil santé (la rubrique ne change pas). */
export default function HealthEntryScreen() {
  const params = useLocalSearchParams<Params>();
  const kind = HealthEntryKind.safeParse(params.kind);
  const profile = useHealthProfile(params.patientId);
  const t = useT();
  if (!kind.success) return <Banner tone="danger" message={t.health.unknownKind} />;
  if (params.entryId && profile.isPending) return <Loading />;
  const entry = params.entryId ? profile.data?.entries.find((e) => e.id === params.entryId) : undefined;
  if (params.entryId && !entry)
    return <Banner tone="danger" message={profile.isError ? errorText(profile.error) : t.health.entryNotFound} />;
  return <EntryForm patientId={params.patientId} who={params.self === '1' ? null : params.who} kind={kind.data} entry={entry} />;
}

function EntryForm({
  patientId,
  who,
  kind,
  entry,
}: {
  patientId: string;
  /** Prénom du proche, ou null pour soi-même. */
  who: string | null;
  kind: HealthEntryKind;
  entry?: {
    id: string;
    label: string;
    year: number | null;
    month: number | null;
    status: HealthEntryRequest['status'];
    relative: HealthEntryRequest['relative'];
    detail: string | null;
  };
}) {
  const save = useSaveEntry(patientId, entry?.id);
  const remove = useRemoveEntry(patientId);
  const t = useT();
  const labels = labelsFor(useLocale());
  const copy = t.health.entryCopy[kind];
  const statusOptions = CONDITION_STATUSES.map((v) => ({ value: v, label: labels.conditionStatus[v] }));
  const relativeOptions = FAMILY_RELATIVES.map((v) => ({ value: v, label: labels.familyRelative[v] }));
  const form = useZodForm(HealthEntryRequest, {
    defaultValues: {
      kind,
      label: entry?.label ?? '',
      year: entry?.year ?? null,
      month: entry?.month ?? null,
      status: entry?.status ?? null,
      relative: entry?.relative ?? null,
      detail: entry?.detail ?? '',
    },
  });
  const title = entry ? entry.label : labels.healthEntry[kind].add;
  const confirmRemove = () =>
    Alert.alert(t.health.removeEntry(entry!.label), t.health.kindOf(labels.healthEntry[kind].title), [
      { text: t.common.keep, style: 'cancel' },
      { text: t.health.removeAction, style: 'destructive', onPress: () => remove.mutate(entry!.id, { onSuccess: () => router.back() }) },
    ]);

  return (
    <Screen>
      <Stack.Screen options={{ title: labels.healthEntry[kind].title }} />
      <AppText variant="heading">{title}</AppText>
      {who && <AppText variant="muted">{t.common.forWhom(who)}</AppText>}
      {remove.isError && <Banner tone="danger" message={errorText(remove.error)} />}
      <Card>
        <Form form={form}>
          <TextField name="label" label={t.health.entryLabel} placeholder={t.common.example(copy.placeholder)} autoCapitalize="sentences" />
          {kind === 'condition' && <ChoiceField name="status" label={t.health.statusQuestion} options={statusOptions} />}
          {kind === 'family_history' && <ChoiceField name="relative" label={t.health.relativeQuestion} options={relativeOptions} />}
          <NumberField name="year" label={copy.year} placeholder={t.common.example('2019')} hint={t.common.optional} maxLength={4} />
          <TextField name="detail" label={t.health.details} hint={t.health.detailsHint(copy.detail)} multiline maxLength={500} />
          <SubmitButton
            form={form}
            title={entry ? t.common.save : t.common.add}
            onSubmit={async (values) => {
              await save.mutateAsync(values);
              router.back();
            }}
          />
        </Form>
      </Card>
      {entry && <Button title={t.health.removeFromProfile} variant="ghost" loading={remove.isPending} onPress={confirmRemove} />}
    </Screen>
  );
}
