import { formatDayLong, formatTime, localDate, type SlotDto } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { BOOKING_DAYS, useDoctor, useLiveSlots, useServices } from '@/features/booking/api';
import { buildDays, firstAvailableDay, type Period, slotsOfDay } from '@/features/booking/calendar';
import { DateStrip, PeriodFilter, SlotGrid, Steps } from '@/features/booking/components';
import { AppText, Banner, Button, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';

/**
 * Étape 3 : la date et l'heure. Bande de jours (places libres par jour), filtre matin / après-midi,
 * grille d'heures — mise à jour EN DIRECT quand un créneau est pris ou libéré.
 */
export default function ChooseSlot() {
  const { doctorId, serviceId } = useLocalSearchParams<{ doctorId: string; serviceId: string }>();
  const doctor = useDoctor(doctorId);
  const service = useServices(doctorId).data?.find((s) => s.id === serviceId);
  const slots = useLiveSlots(doctor.data, serviceId);
  const [day, setDay] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>('all');
  const [selected, setSelected] = useState<SlotDto | null>(null);

  const tz = doctor.data?.timezone ?? 'UTC';
  const days = useMemo(() => buildDays(slots.data ?? [], tz, localDate(new Date(), tz), BOOKING_DAYS), [slots.data, tz]);
  const currentDay = day ?? firstAvailableDay(days);
  const visible = currentDay ? slotsOfDay(slots.data ?? [], currentDay, tz, period) : [];
  // Créneau choisi puis pris par quelqu'un d'autre (temps réel) : la sélection disparaît.
  const stillFree = selected && slots.data?.some((s) => s.id === selected.id) ? selected : null;

  if (doctor.isPending || slots.isPending) return <Loading label="Recherche des créneaux libres…" />;

  return (
    <Screen
      footer={
        stillFree && (
          <Button
            title={`Continuer — ${formatDayLong(stillFree.startsAt, tz).replace(/ \d{4}$/, '')} à ${formatTime(stillFree.startsAt, tz)}`}
            onPress={() =>
              router.push({
                pathname: '/reserver/confirmer',
                params: { doctorId, serviceId, slotId: stillFree.id, startsAt: stillFree.startsAt },
              })
            }
          />
        )
      }
    >
      <Steps current={3} />
      <AppText variant="heading">Quand souhaitez-vous venir ?</AppText>
      {service && doctor.data && (
        <AppText variant="muted">{`${service.label} · ${service.durationMinutes} min · Dr ${doctor.data.lastName}`}</AppText>
      )}
      {slots.isError && <Banner tone="danger" message={errorText(slots.error)} />}

      <DateStrip
        days={days}
        selected={currentDay}
        onSelect={(d) => {
          setDay(d);
          setSelected(null);
        }}
      />
      <PeriodFilter value={period} onChange={setPeriod} />

      {currentDay && <AppText variant="label">{formatDayLong(`${currentDay}T12:00:00Z`, 'UTC')}</AppText>}
      {visible.length === 0 ? (
        <EmptyState
          title={days.every((d) => d.available === 0) ? 'Aucun créneau libre ces prochaines semaines' : 'Aucun créneau à ce moment'}
          message={
            days.every((d) => d.available === 0)
              ? 'Appelez le cabinet : une place peut se libérer.'
              : 'Essayez un autre jour ou un autre moment.'
          }
        />
      ) : (
        <SlotGrid slots={visible} tz={tz} selected={stillFree?.id ?? null} onSelect={setSelected} />
      )}
      <AppText variant="small">Les disponibilités se mettent à jour en direct.</AppText>
    </Screen>
  );
}
