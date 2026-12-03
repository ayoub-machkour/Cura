import { ACTIVITY_LABELS, ACTIVITY_LEVELS, ALCOHOL_HABITS, ALCOHOL_LABELS, Lifestyle, TOBACCO_HABITS, TOBACCO_LABELS } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useHealthProfile, useSaveLifestyle } from '@/features/health/api';
import { AppText, Banner, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { ChoiceField, Form, SubmitButton, useZodForm } from '@/ui/form';

const options = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((v) => ({ value: v, label: labels[v] }));
const TOBACCO = options(TOBACCO_HABITS, TOBACCO_LABELS);
const ALCOHOL = options(ALCOHOL_HABITS, ALCOHOL_LABELS);
const ACTIVITY = options(ACTIVITY_LEVELS, ACTIVITY_LABELS);

/** Tabac, alcool, activité physique : trois questions, chacune facultative. */
export default function LifestyleScreen() {
  const { patientId, who } = useLocalSearchParams<{ patientId: string; who: string }>();
  const profile = useHealthProfile(patientId);
  if (profile.isPending) return <Loading />;
  if (profile.isError) return <Banner tone="danger" message={errorText(profile.error)} />;
  return <LifestyleForm patientId={patientId} who={who} current={profile.data.lifestyle} />;
}

function LifestyleForm({ patientId, who, current }: { patientId: string; who: string; current: Lifestyle }) {
  const save = useSaveLifestyle(patientId);
  const form = useZodForm(Lifestyle, { defaultValues: { tobacco: current.tobacco, alcohol: current.alcohol, activity: current.activity } });
  return (
    <Screen>
      <AppText variant="muted">
        {who === 'Moi' ? 'Ces habitudes aident votre médecin à évaluer vos risques.' : `Les habitudes de ${who}, pour son médecin.`}
      </AppText>
      <Card>
        <Form form={form}>
          <ChoiceField name="tobacco" label="Fumez-vous ?" options={TOBACCO} />
          <ChoiceField name="alcohol" label="Consommez-vous de l’alcool ?" options={ALCOHOL} />
          <ChoiceField name="activity" label="Pratiquez-vous une activité physique ?" options={ACTIVITY} />
          <SubmitButton
            form={form}
            title="Enregistrer"
            onSubmit={async (values) => {
              await save.mutateAsync(values);
              router.back();
            }}
          />
        </Form>
      </Card>
    </Screen>
  );
}
