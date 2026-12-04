import { ACTIVITY_LEVELS, ALCOHOL_HABITS, labelsFor, Lifestyle, TOBACCO_HABITS } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useHealthProfile, useSaveLifestyle } from '@/features/health/api';
import { useLocale, useT } from '@/i18n';
import { AppText, Banner, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { ChoiceField, Form, SubmitButton, useZodForm } from '@/ui/form';

const options = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((v) => ({ value: v, label: labels[v] }));

/** Tabac, alcool, activité physique : trois questions, chacune facultative. */
export default function LifestyleScreen() {
  const { patientId, who, self } = useLocalSearchParams<{ patientId: string; who: string; self?: string }>();
  const profile = useHealthProfile(patientId);
  if (profile.isPending) return <Loading />;
  if (profile.isError) return <Banner tone="danger" message={errorText(profile.error)} />;
  return <LifestyleForm patientId={patientId} who={self === '1' ? null : who} current={profile.data.lifestyle} />;
}

function LifestyleForm({ patientId, who, current }: { patientId: string; who: string | null; current: Lifestyle }) {
  const save = useSaveLifestyle(patientId);
  const t = useT();
  const labels = labelsFor(useLocale());
  const form = useZodForm(Lifestyle, { defaultValues: { tobacco: current.tobacco, alcohol: current.alcohol, activity: current.activity } });
  return (
    <Screen>
      <AppText variant="muted">{t.health.lifestyleIntro(who)}</AppText>
      <Card>
        <Form form={form}>
          <ChoiceField name="tobacco" label={t.health.smokeQuestion} options={options(TOBACCO_HABITS, labels.tobacco)} />
          <ChoiceField name="alcohol" label={t.health.alcoholQuestion} options={options(ALCOHOL_HABITS, labels.alcohol)} />
          <ChoiceField name="activity" label={t.health.activityQuestion} options={options(ACTIVITY_LEVELS, labels.activity)} />
          <SubmitButton
            form={form}
            title={t.common.save}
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
