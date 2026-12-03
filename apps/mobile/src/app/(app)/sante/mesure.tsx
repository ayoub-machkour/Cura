import { CreateMeasurementRequest, localDate } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useAddMeasurement } from '@/features/health/api';
import { AppText, Card, Screen } from '@/ui/components';
import { DateField, Form, NumberField, SubmitButton, useZodForm } from '@/ui/form';

/** Taille et/ou poids à une date (aujourd'hui par défaut). L'IMC est calculé à l'affichage. */
export default function MeasurementScreen() {
  const { patientId, who } = useLocalSearchParams<{ patientId: string; who: string }>();
  const add = useAddMeasurement(patientId);
  const form = useZodForm(CreateMeasurementRequest, {
    defaultValues: { measuredOn: localDate(new Date(), 'Africa/Casablanca'), heightCm: null, weightKg: null },
  });
  return (
    <Screen>
      <AppText variant="muted">
        {who === 'Moi' ? 'Renseignez la taille, le poids ou les deux.' : `La taille et le poids de ${who}.`}
      </AppText>
      <Card>
        <Form form={form}>
          <NumberField name="heightCm" label="Taille (cm)" placeholder="ex. 172" decimal maxLength={5} />
          <NumberField name="weightKg" label="Poids (kg)" placeholder="ex. 68,5" decimal maxLength={5} />
          <DateField name="measuredOn" label="Date de la mesure" hint="JJ/MM/AAAA" />
          <SubmitButton
            form={form}
            title="Ajouter"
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
