import {
  CONDITION_STATUS_LABELS,
  CONDITION_STATUSES,
  FAMILY_RELATIVE_LABELS,
  FAMILY_RELATIVES,
  HEALTH_ENTRY_LABELS,
  HealthEntryKind,
  HealthEntryRequest,
} from '@cura/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';
import { useHealthProfile, useRemoveEntry, useSaveEntry } from '@/features/health/api';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { ChoiceField, Form, NumberField, SubmitButton, TextField, useZodForm } from '@/ui/form';

type Params = { patientId: string; who: string; kind: string; entryId?: string };

/** Aide à la saisie propre à chaque rubrique (exemples, sens de l'année, précisions utiles). */
const COPY: Record<HealthEntryKind, { placeholder: string; year: string; detail: string }> = {
  condition: { placeholder: 'ex. Diabète de type 2', year: 'Depuis quelle année ?', detail: 'Suivi, traitement, médecin qui vous suit…' },
  medication: {
    placeholder: 'ex. Metformine 850 mg',
    year: 'Depuis quelle année ?',
    detail: 'Dose et fréquence (ex. 1 comprimé matin et soir)',
  },
  allergy: { placeholder: 'ex. Pénicilline, arachide', year: 'Année de découverte', detail: 'Réaction observée (ex. urticaire, œdème)' },
  family_history: {
    placeholder: 'ex. Diabète, cancer du sein',
    year: 'Année du diagnostic',
    detail: 'Âge au diagnostic, autres précisions',
  },
  surgery: { placeholder: 'ex. Appendicectomie', year: 'Année de l’opération', detail: 'Hôpital, complications…' },
  vaccine: { placeholder: 'ex. Tétanos, hépatite B', year: 'Année de la dose', detail: 'Rappel, lot…' },
};
const STATUS_OPTIONS = CONDITION_STATUSES.map((v) => ({ value: v, label: CONDITION_STATUS_LABELS[v] }));
const RELATIVE_OPTIONS = FAMILY_RELATIVES.map((v) => ({ value: v, label: FAMILY_RELATIVE_LABELS[v] }));

/** Ajout ou modification d'un élément du profil santé (la rubrique ne change pas). */
export default function HealthEntryScreen() {
  const params = useLocalSearchParams<Params>();
  const kind = HealthEntryKind.safeParse(params.kind);
  const profile = useHealthProfile(params.patientId);
  if (!kind.success) return <Banner tone="danger" message="Rubrique inconnue." />;
  if (params.entryId && profile.isPending) return <Loading />;
  const entry = params.entryId ? profile.data?.entries.find((e) => e.id === params.entryId) : undefined;
  if (params.entryId && !entry)
    return <Banner tone="danger" message={profile.isError ? errorText(profile.error) : 'Élément introuvable.'} />;
  return <EntryForm patientId={params.patientId} who={params.who} kind={kind.data} entry={entry} />;
}

function EntryForm({
  patientId,
  who,
  kind,
  entry,
}: {
  patientId: string;
  who: string;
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
  const copy = COPY[kind];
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
  const title = entry ? entry.label : HEALTH_ENTRY_LABELS[kind].add;
  const confirmRemove = () =>
    Alert.alert(`Retirer « ${entry!.label} » ?`, `Rubrique ${HEALTH_ENTRY_LABELS[kind].title.toLowerCase()}`, [
      { text: 'Garder', style: 'cancel' },
      { text: 'Retirer', style: 'destructive', onPress: () => remove.mutate(entry!.id, { onSuccess: () => router.back() }) },
    ]);

  return (
    <Screen>
      <Stack.Screen options={{ title: HEALTH_ENTRY_LABELS[kind].title }} />
      <AppText variant="heading">{title}</AppText>
      {who !== 'Moi' && <AppText variant="muted">{`Pour ${who}`}</AppText>}
      {remove.isError && <Banner tone="danger" message={errorText(remove.error)} />}
      <Card>
        <Form form={form}>
          <TextField name="label" label="Intitulé" placeholder={copy.placeholder} autoCapitalize="sentences" />
          {kind === 'condition' && <ChoiceField name="status" label="Où en êtes-vous ?" options={STATUS_OPTIONS} />}
          {kind === 'family_history' && <ChoiceField name="relative" label="Qui est concerné ?" options={RELATIVE_OPTIONS} />}
          <NumberField name="year" label={copy.year} placeholder="ex. 2019" hint="Facultatif" maxLength={4} />
          <TextField name="detail" label="Précisions" hint={`${copy.detail}. Facultatif.`} multiline maxLength={500} />
          <SubmitButton
            form={form}
            title={entry ? 'Enregistrer' : 'Ajouter'}
            onSubmit={async (values) => {
              await save.mutateAsync(values);
              router.back();
            }}
          />
        </Form>
      </Card>
      {entry && <Button title="Retirer de mon profil" variant="ghost" loading={remove.isPending} onPress={confirmRemove} />}
    </Screen>
  );
}
