import { formatPrice } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useDoctor, useServices } from '@/features/booking/api';
import { ChoiceCard, Steps } from '@/features/booking/components';
import { AppText, Banner, Button, EmptyState, Loading, Screen } from '@/ui/components';
import { useT } from '@/i18n';
import { errorText } from '@/ui/errors';

/** Étape 2 : le soin, avec sa durée et son prix indicatif. */
export default function ChooseService() {
  const { doctorId } = useLocalSearchParams<{ doctorId: string }>();
  const doctor = useDoctor(doctorId);
  const services = useServices(doctorId);
  const t = useT();
  if (services.isPending || doctor.isPending) return <Loading />;
  return (
    <Screen>
      <Steps current={2} />
      <AppText variant="heading">{t.booking.whichService}</AppText>
      {doctor.data && (
        <AppText variant="muted">{`${t.common.doctorFull(doctor.data.firstName, doctor.data.lastName)} · ${doctor.data.specialty}`}</AppText>
      )}
      <Button
        title={t.doctorProfile.seeProfile}
        variant="ghost"
        onPress={() => router.push({ pathname: '/reserver/[doctorId]/profil', params: { doctorId } })}
      />
      {services.isError && <Banner tone="danger" message={errorText(services.error)} />}
      {services.data?.length === 0 && <EmptyState title={t.booking.noService} message={t.booking.callToBook} />}
      {services.data?.map((s) => (
        <ChoiceCard
          key={s.id}
          title={s.label}
          subtitle={t.common.minutes(s.durationMinutes)}
          aside={s.priceCents > 0 ? formatPrice(s.priceCents) : undefined}
          onPress={() => router.push({ pathname: '/reserver/[doctorId]/[serviceId]', params: { doctorId, serviceId: s.id } })}
        />
      ))}
    </Screen>
  );
}
