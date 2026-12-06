import { formatDayLong, formatPrice, formatTime, type SlotDto, type SlotHoldResponse } from '@cura/shared';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { slotConflict, useBook, useDoctor, useFamily, useHoldSlot, useServices } from '@/features/booking/api';
import { Steps } from '@/features/booking/components';
import { useUser } from '@/lib/session';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { useT } from '@/i18n';
import { errorText } from '@/ui/errors';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';

/** `patientId` : place de liste d'attente proposée à un proche, déjà choisi. */
type Params = { doctorId: string; serviceId: string; slotId: string; startsAt: string; patientId?: string };

/** Secondes restantes avant l'expiration de la pré-réservation. */
function useCountdown(expiresAt: string | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  return expiresAt ? Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000)) : null;
}

/**
 * Étape 4 : le créneau est PRÉ-RÉSERVÉ quelques minutes pour ce patient pendant qu'il confirme.
 * La clé d'idempotence est créée une fois par créneau : un double appui ou un nouvel essai après
 * une coupure réseau ne crée jamais deux rendez-vous.
 */
export default function Confirm() {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const t = useT();
  const params = useLocalSearchParams<Params>();
  const user = useUser();
  const doctor = useDoctor(params.doctorId).data;
  const service = useServices(params.doctorId).data?.find((s) => s.id === params.serviceId);
  const family = useFamily();
  const hold = useHoldSlot();
  const book = useBook();
  const [slot, setSlot] = useState({ id: params.slotId, startsAt: params.startsAt });
  const [patientId, setPatientId] = useState<string>(params.patientId ?? user.patientId ?? '');
  const [alternatives, setAlternatives] = useState<SlotDto[] | null>(null);
  const [booked, setBooked] = useState(false);
  const idempotencyKey = useRef(randomUUID());

  // Pré-réservation du créneau dès l'arrivée sur l'écran (et à chaque changement de créneau).
  const { mutate: holdSlot } = hold;
  useEffect(() => {
    holdSlot({ slotId: slot.id, serviceId: params.serviceId });
  }, [slot.id, params.serviceId, holdSlot]);
  // Pendant une nouvelle pré-réservation, l'ancienne ne vaut plus rien.
  const holdResult: SlotHoldResponse | null = hold.isPending ? null : (hold.data ?? null);
  const secondsLeft = useCountdown(holdResult?.expiresAt);

  const tz = doctor?.timezone ?? 'UTC';
  if (!doctor || !service) return <Loading />;
  const when = t.common.at(formatDayLong(slot.startsAt, tz), formatTime(slot.startsAt, tz));

  if (booked) {
    return (
      <Screen>
        <View style={styles.success}>
          <View style={styles.successIcon}>
            <Text style={{ fontSize: 36, color: colors.onPrimary }}>✓</Text>
          </View>
          <AppText variant="title" style={{ textAlign: 'center' }}>
            {t.booking.booked}
          </AppText>
          <AppText variant="muted" style={{ textAlign: 'center' }}>
            {t.booking.bookedDetail(service.label, t.common.doctor(doctor.lastName), when)}
          </AppText>
          <AppText variant="small" style={{ textAlign: 'center' }}>
            {t.booking.reminder}
          </AppText>
        </View>
        <Button
          title={t.booking.seeMine}
          onPress={() => {
            // Fermer le parcours de réservation (le prochain passage repart du début), puis l'accueil.
            router.dismissAll();
            router.navigate('/');
          }}
        />
      </Screen>
    );
  }

  const chooseAlternative = (alt: SlotDto) => {
    setAlternatives(null);
    setSlot({ id: alt.id, startsAt: alt.startsAt });
    idempotencyKey.current = randomUUID(); // autre créneau = autre réservation
  };

  const confirm = () =>
    book.mutate(
      {
        slotId: slot.id,
        appointmentTypeId: service.id,
        idempotencyKey: idempotencyKey.current,
        holdToken: holdResult?.holdToken,
        ...(patientId && patientId !== user.patientId ? { patientId } : {}),
      },
      {
        onSuccess: () => setBooked(true),
        onError: (err) => {
          const conflict = slotConflict(err);
          if (conflict) setAlternatives(conflict.alternatives);
        },
      },
    );

  const holdLost = hold.isError || secondsLeft === 0;
  const members = [
    { id: user.patientId ?? '', label: t.common.me },
    ...(family.data ?? []).map((m) => ({ id: m.patient.id, label: `${m.patient.firstName} ${m.patient.lastName}` })),
  ];

  return (
    <Screen
      footer={
        !alternatives && (
          <Button title={t.booking.confirm} loading={book.isPending} disabled={hold.isPending || holdLost} onPress={confirm} />
        )
      }
    >
      <Steps current={4} />
      <Card>
        <AppText variant="small">{t.booking.yours}</AppText>
        <AppText variant="heading">{when}</AppText>
        <AppText>{`${service.label} · ${t.common.minutes(service.durationMinutes)}`}</AppText>
        <AppText variant="muted">{`${t.common.doctorFull(doctor.firstName, doctor.lastName)} · ${doctor.specialty}`}</AppText>
        {service.priceCents > 0 && <AppText variant="muted">{t.booking.price(formatPrice(service.priceCents))}</AppText>}
      </Card>

      {hold.isPending && <Banner message={t.booking.holding} />}
      {holdResult && secondsLeft !== null && secondsLeft > 0 && (
        <Banner
          tone="success"
          message={t.booking.heldFor(`${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`)}
        />
      )}
      {holdLost && !alternatives && (
        <View style={{ gap: space.sm }}>
          <Banner tone="warning" title={t.booking.slotGone} message={hold.isError ? errorText(hold.error) : t.booking.timeout} />
          <Button title={t.booking.chooseOther} variant="secondary" onPress={() => router.back()} />
        </View>
      )}

      {members.length > 1 && (
        <View style={{ gap: space.sm }}>
          <AppText variant="label">{t.booking.forWhom}</AppText>
          <View accessibilityRole="radiogroup" accessibilityLabel={t.booking.forWhom} style={styles.choices}>
            {members.map((m) => {
              const selected = m.id === patientId;
              return (
                <Pressable
                  key={m.id}
                  accessibilityRole="radio"
                  accessibilityLabel={m.label}
                  accessibilityState={{ checked: selected }}
                  onPress={() => setPatientId(m.id)}
                  style={[styles.choice, selected && styles.choiceSelected]}
                >
                  <Text style={[text.body, selected && { color: colors.primary, fontWeight: '600' }]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {book.isError && !alternatives && <Banner tone="danger" message={errorText(book.error)} />}
      {alternatives && (
        <View style={{ gap: space.sm }}>
          <Banner tone="warning" title={t.booking.justTaken} message={alternatives.length ? t.booking.nearest : t.booking.noneNear} />
          {alternatives.map((alt) => (
            <Button
              key={alt.id}
              variant="secondary"
              title={t.common.at(formatDayLong(alt.startsAt, tz).replace(/ \d{4}$/, ''), formatTime(alt.startsAt, tz))}
              onPress={() => chooseAlternative(alt)}
            />
          ))}
          <Button title={t.booking.backToCalendar} variant="ghost" onPress={() => router.back()} />
        </View>
      )}
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  success: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  successIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    minHeight: TOUCH_MIN - 4,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  choiceSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
}));
