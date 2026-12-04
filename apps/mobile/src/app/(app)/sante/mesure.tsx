import { CreateMeasurementRequest, localDate } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useAddMeasurement } from '@/features/health/api';
import { useT } from '@/i18n';
import { AppText, Card, Screen } from '@/ui/components';
import { DateField, Form, NumberField, SubmitButton, useZodForm } from '@/ui/form';

/** Taille et/ou poids à une date (aujourd'hui par défaut). L'IMC est calculé à l'affichage. */
export default function MeasurementScreen() {
  const { patientId, who, self } = useLocalSearchParams<{ patientId: string; who: string; self?: string }>();
  const add = useAddMeasurement(patientId);
  const t = useT();
  const form = useZodForm(CreateMeasurementRequest, {
    defaultValues: { measuredOn: localDate(new Date(), 'Africa/Casablanca'), heightCm: null, weightKg: null },
  });
  return (
    <Screen>
      <AppText variant="muted">{t.health.measurementIntro(self === '1' ? null : who)}</AppText>
      <Card>
        <Form form={form}>
          <NumberField name="heightCm" label={t.health.heightCm} placeholder={t.common.example('172')} decimal maxLength={5} />
          <NumberField name="weightKg" label={t.health.weightKg} placeholder={t.common.example('68,5')} decimal maxLength={5} />
          <DateField name="measuredOn" label={t.health.measuredOn} />
          <SubmitButton
            form={form}
            title={t.common.add}
            onSubmit={async (values) => {
              await add.mutateAsync(values);
              router.back();
            }}
          />
        </Form>
      </Card>
    </Screen>
  );
}
