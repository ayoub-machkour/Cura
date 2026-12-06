import { localDate, type WaitlistPeriod } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useDoctor, useFamily, useServices } from '@/features/booking/api';
import { rangeDates, useJoinWaitlist, type WaitlistRange } from '@/features/waitlist/api';
import { useT } from '@/i18n';
import { useUser } from '@/lib/session';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips } from '@/ui/segmented';
import { makeStyles, space } from '@/ui/theme';

/**
 * Liste d'attente : pour qui, dans quel délai, à quel moment de la journée. Trois choix simples,
 * pas de calendrier : le patient est prévenu par notification dès qu'une place correspondante se libère.
 */
export default function JoinWaitlist() {
  const { doctorId, serviceId } = useLocalSearchParams<{ doctorId: string; serviceId?: string }>();
  const t = useT();
  const s = useS();
  const user = useUser();
  const doctor = useDoctor(doctorId).data;
  const service = useServices(doctorId).data?.find((x) => x.id === serviceId);
  const family = useFamily();
  const join = useJoinWaitlist();
  const [patientId, setPatientId] = useState(user.patientId ?? '');
  const [range, setRange] = useState<WaitlistRange>('twoWeeks');
  const [period, setPeriod] = useState<WaitlistPeriod>('any');

  if (!doctor) return <Loading />;
  const doctorLabel = t.common.doctor(doctor.lastName);

  if (join.isSuccess) {
    return (
      <Screen footer={<Button title={t.waitlist.back} onPress={() => (router.dismissAll(), router.navigate('/'))} />}>
        <View style={s.done}>
          <View style={s.doneIcon}>
            <Text style={s.doneMark}>✓</Text>
          </View>
          <AppText variant="title" style={{ textAlign: 'center' }}>
            {t.waitlist.joined}
          </AppText>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            {t.waitlist.joinedDetail}
          </AppText>
        </View>
      </Screen>
    );
  }

  const members = [
    { value: user.patientId ?? '', label: t.common.me },
    ...(family.data ?? []).map((m) => ({ value: m.patient.id, label: `${m.patient.firstName} ${m.patient.lastName}` })),
  ];

  return (
    <Screen
      footer={
        <Button
          title={t.waitlist.submit}
          loading={join.isPending}
          onPress={() =>
            join.mutate({
              doctorId,
              ...(serviceId ? { appointmentTypeId: serviceId } : {}),
              ...(patientId && patientId !== user.patientId ? { patientId } : {}),
              ...rangeDates(range, localDate(new Date(), doctor.timezone)),
              dayPeriod: period,
            })
          }
        />
      }
    >
      <AppText variant="heading">{t.waitlist.title}</AppText>
      <Card>
        <AppText>{service ? `${service.label} · ${doctorLabel}` : doctorLabel}</AppText>
        <AppText variant="muted">{t.waitlist.intro(doctorLabel)}</AppText>
      </Card>
      {members.length > 1 && <Chips label={t.booking.forWhom} options={members} value={patientId} onChange={setPatientId} />}
      <AppText variant="label">{t.waitlist.within}</AppText>
      <Chips
        label={t.waitlist.within}
        options={(['week', 'twoWeeks', 'month'] as const).map((r) => ({ value: r, label: t.waitlist.ranges[r] }))}
        value={range}
        onChange={setRange}
      />
      <AppText variant="label">{t.waitlist.period}</AppText>
      <Chips
        label={t.waitlist.period}
        options={(['any', 'morning', 'afternoon'] as const).map((p) => ({ value: p, label: t.waitlist.periods[p] }))}
        value={period}
        onChange={setPeriod}
      />
      {join.isError && <Banner tone="danger" message={errorText(join.error)} />}
    </Screen>
  );
}

const useS = makeStyles((colors) => ({
  done: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingVertical: space.xl },
  doneIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
  doneMark: { fontSize: 36, color: colors.onPrimary },
}));
