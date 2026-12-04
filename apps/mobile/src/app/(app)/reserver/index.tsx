import { Redirect, router } from 'expo-router';
import { useDoctors } from '@/features/booking/api';
import { ChoiceCard, Steps } from '@/features/booking/components';
import { AppText, Banner, EmptyState, Loading, Screen } from '@/ui/components';
import { useT } from '@/i18n';
import { errorText } from '@/ui/errors';

/** Étape 1 : le médecin (passée automatiquement quand le cabinet n'en compte qu'un). */
export default function ChooseDoctor() {
  const doctors = useDoctors();
  const t = useT();
  if (doctors.isPending) return <Loading />;
  if (doctors.data?.length === 1)
    return <Redirect href={{ pathname: '/reserver/[doctorId]', params: { doctorId: doctors.data[0]!.id } }} />;
  return (
    <Screen>
      <Steps current={1} />
      <AppText variant="heading">{t.booking.whichDoctor}</AppText>
      {doctors.isError && <Banner tone="danger" message={errorText(doctors.error)} />}
      {doctors.data?.length === 0 && <EmptyState title={t.booking.noDoctor} />}
      {doctors.data?.map((d) => (
        <ChoiceCard
          key={d.id}
          title={t.common.doctorFull(d.firstName, d.lastName)}
          subtitle={d.specialty}
          onPress={() => router.push({ pathname: '/reserver/[doctorId]', params: { doctorId: d.id } })}
        />
      ))}
    </Screen>
  );
}
