import { formatDayLong, formatTime, localDate, type SlotDto } from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { BOOKING_DAYS, useDoctor, useLiveSlots, useServices } from '@/features/booking/api';
import { buildDays, firstAvailableDay, type Period, slotsOfDay } from '@/features/booking/calendar';
import { DateStrip, PeriodFilter, SlotGrid, Steps } from '@/features/booking/components';
import { AppText, Banner, Button, Card, EmptyState, Loading, Screen } from '@/ui/components';
import { useT } from '@/i18n';
import { errorText } from '@/ui/errors';

/**
 * Étape 3 : la date et l'heure. Bande de jours (places libres par jour), filtre matin / après-midi,
 * grille d'heures, mise à jour EN DIRECT quand un créneau est pris ou libéré.
 */
export default function ChooseSlot() {
  const { doctorId, serviceId } = useLocalSearchParams<{ doctorId: string; serviceId: string }>();
  const doctor = useDoctor(doctorId);
  const t = useT();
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

  if (doctor.isPending || slots.isPending) return <Loading label={t.booking.searching} />;

  return (
    <Screen
      footer={
        stillFree && (
          <Button
            title={t.booking.continueAt(
              t.common.at(formatDayLong(stillFree.startsAt, tz).replace(/ \d{4}$/, ''), formatTime(stillFree.startsAt, tz)),
            )}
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
      <AppText variant="heading">{t.booking.when}</AppText>
      {service && doctor.data && (
        <AppText variant="muted">{`${service.label} · ${t.common.minutes(service.durationMinutes)} · ${t.common.doctor(doctor.data.lastName)}`}</AppText>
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
          title={days.every((d) => d.available === 0) ? t.booking.noSlotsWeeks : t.booking.noSlotsNow}
          message={days.every((d) => d.available === 0) ? t.booking.callForPlace : t.booking.tryOther}
        />
      ) : (
        <SlotGrid slots={visible} tz={tz} selected={stillFree?.id ?? null} onSelect={setSelected} />
      )}
      <AppText variant="small">{t.booking.live}</AppText>
      {/* Rien qui convient : liste d'attente, prévenu dès qu'une place se libère. */}
      <Card>
        <AppText variant="label">{t.waitlist.invite}</AppText>
        <AppText variant="muted">{t.waitlist.inviteHint}</AppText>
        <Button
          variant="secondary"
          title={t.waitlist.join}
          onPress={() => router.push({ pathname: '/reserver/attente', params: { doctorId, serviceId } })}
        />
      </Card>
    </Screen>
  );
}
