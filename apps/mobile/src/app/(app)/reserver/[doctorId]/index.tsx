import { formatPrice } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useDoctor, useServices } from '@/features/booking/api';
import { ChoiceCard, Steps } from '@/features/booking/components';
import { AppText, Banner, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';

/** Étape 2 : le soin, avec sa durée et son prix indicatif. */
export default function ChooseService() {
  const { doctorId } = useLocalSearchParams<{ doctorId: string }>();
  const doctor = useDoctor(doctorId);
  const services = useServices(doctorId);
  if (services.isPending || doctor.isPending) return <Loading />;
  return (
    <Screen>
      <Steps current={2} />
      <AppText variant="heading">Pour quel motif ?</AppText>
      {doctor.data && <AppText variant="muted">{`Dr ${doctor.data.firstName} ${doctor.data.lastName} · ${doctor.data.specialty}`}</AppText>}
      {services.isError && <Banner tone="danger" message={errorText(services.error)} />}
      {services.data?.length === 0 && (
        <EmptyState title="Aucun soin réservable en ligne" message="Appelez le cabinet pour prendre rendez-vous." />
      )}
      {services.data?.map((s) => (
        <ChoiceCard
          key={s.id}
          title={s.label}
          subtitle={`${s.durationMinutes} min`}
          aside={s.priceCents > 0 ? formatPrice(s.priceCents) : undefined}
          onPress={() => router.push({ pathname: '/reserver/[doctorId]/[serviceId]', params: { doctorId, serviceId: s.id } })}
        />
      ))}
    </Screen>
  );
}
