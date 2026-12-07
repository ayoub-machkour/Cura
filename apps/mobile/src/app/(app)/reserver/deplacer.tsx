import { formatDayLong, formatTime, localDate, type SlotDto } from '@cura/shared';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useReschedule } from '@/features/appointments/api';
import { BOOKING_DAYS, slotConflict, useDoctor, useLiveSlots, useServices } from '@/features/booking/api';
import { buildDays, firstAvailableDay, type Period, slotsOfDay } from '@/features/booking/calendar';
import { DateStrip, PeriodFilter, SlotGrid } from '@/features/booking/components';
import { useT } from '@/i18n';
import { AppText, Banner, Button, Card, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { makeStyles, space, useTheme } from '@/ui/theme';

type Params = { appointmentId: string; doctorId: string; serviceId: string; startsAt: string; slotId: string };

/**
 * Changer de rendez-vous : une nouvelle heure chez le même médecin, pour le même soin. L'ancien
 * créneau n'est libéré qu'une fois le nouveau pris (une seule opération côté serveur) ; la clé
 * d'idempotence évite tout double déplacement en cas de double appui ou de coupure réseau.
 */
export default function Reschedule() {
  const params = useLocalSearchParams<Params>();
  const t = useT();
  const { colors } = useTheme();
  const styles = useStyles();
  const doctor = useDoctor(params.doctorId);
  const service = useServices(params.doctorId).data?.find((s) => s.id === params.serviceId);
  const slots = useLiveSlots(doctor.data, params.serviceId);
  const move = useReschedule();
  const [day, setDay] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>('all');
  const [selected, setSelected] = useState<SlotDto | null>(null);
  const [alternatives, setAlternatives] = useState<SlotDto[] | null>(null);
  const [moved, setMoved] = useState<SlotDto | null>(null);
  const key = useRef(randomUUID());

  const tz = doctor.data?.timezone ?? 'UTC';
  // Le créneau actuel n'est pas « libre » pour soi : il n'est pas proposé.
  const free = useMemo(() => (slots.data ?? []).filter((s) => s.id !== params.slotId), [slots.data, params.slotId]);
  const days = useMemo(() => buildDays(free, tz, localDate(new Date(), tz), BOOKING_DAYS), [free, tz]);
  const currentDay = day ?? firstAvailableDay(days);
  const visible = currentDay ? slotsOfDay(free, currentDay, tz, period) : [];
  const stillFree = selected && free.some((s) => s.id === selected.id) ? selected : null;
  const short = (iso: string) => t.common.at(formatDayLong(iso, tz).replace(/ \d{4}$/, ''), formatTime(iso, tz));

  if (doctor.isPending || slots.isPending) return <Loading label={t.booking.searching} />;

  const choose = (slot: SlotDto) => {
    setSelected(slot);
    setAlternatives(null);
    key.current = randomUUID(); // autre créneau = autre déplacement
  };
  const submit = (slot: SlotDto) =>
    move.mutate(
      { id: params.appointmentId, body: { slotId: slot.id, idempotencyKey: key.current } },
      {
        onSuccess: () => setMoved(slot),
        onError: (err) => {
          const conflict = slotConflict(err);
          if (conflict) setAlternatives(conflict.alternatives.filter((s) => s.id !== params.slotId));
        },
      },
    );

  if (moved) {
    return (
      <Screen>
        <View style={styles.success}>
          <View style={styles.successIcon}>
            <Text style={{ fontSize: 36, color: colors.onPrimary }}>✓</Text>
          </View>
          <AppText variant="title" style={{ textAlign: 'center' }}>
            {t.reschedule.done}
          </AppText>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            {t.reschedule.doneDetail(
              service?.label ?? t.common.appointment,
              doctor.data ? t.common.doctor(doctor.data.lastName) : t.common.yourDoctor,
              t.common.at(formatDayLong(moved.startsAt, tz), formatTime(moved.startsAt, tz)),
            )}
          </AppText>
        </View>
        <Button
          title={t.reschedule.back}
          onPress={() => {
            router.dismissAll();
            router.navigate('/');
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        stillFree &&
        !alternatives && (
          <Button title={t.reschedule.moveTo(short(stillFree.startsAt))} loading={move.isPending} onPress={() => submit(stillFree)} />
        )
      }
    >
      <Card>
        <AppText variant="small">{t.reschedule.current}</AppText>
        <AppText variant="heading">{t.common.at(formatDayLong(params.startsAt, tz), formatTime(params.startsAt, tz))}</AppText>
        {service && doctor.data && <AppText variant="muted">{`${service.label} · ${t.common.doctor(doctor.data.lastName)}`}</AppText>}
      </Card>
      <AppText variant="muted">{t.reschedule.hint}</AppText>
      {slots.isError && <Banner tone="danger" message={errorText(slots.error)} />}
      {move.isError && !alternatives && <Banner tone="danger" message={errorText(move.error)} />}

      {alternatives ? (
        <View style={{ gap: space.sm }}>
          <Banner tone="warning" title={t.booking.justTaken} message={alternatives.length ? t.booking.nearest : t.booking.noneNear} />
          {alternatives.map((alt) => (
            <Button
              key={alt.id}
              variant="secondary"
              title={t.reschedule.moveTo(short(alt.startsAt))}
              loading={move.isPending && move.variables?.body.slotId === alt.id}
              onPress={() => {
                key.current = randomUUID();
                submit(alt);
              }}
            />
          ))}
          <Button title={t.booking.backToCalendar} variant="ghost" onPress={() => setAlternatives(null)} />
        </View>
      ) : (
        <>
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
            <SlotGrid slots={visible} tz={tz} selected={stillFree?.id ?? null} onSelect={choose} />
          )}
          <AppText variant="small">{t.booking.live}</AppText>
        </>
      )}
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  success: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  successIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
}));
