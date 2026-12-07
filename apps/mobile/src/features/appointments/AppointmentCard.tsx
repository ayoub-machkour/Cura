import Ionicons from '@expo/vector-icons/Ionicons';
import type { AppointmentDto, AppointmentStatus } from '@cura/shared';
import { formatDayLong, formatTime } from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { AppText, Badge, Banner, Button, Card, type Tone } from '@/ui/components';
import { useRtl, useT } from '@/i18n';
import { errorText } from '@/ui/errors';
import { makeStyles, radius, space, useTheme } from '@/ui/theme';
import { useDoctorProfile } from '@/features/booking/api';
import { Directions } from '@/features/doctors/Directions';
import { addToCalendar } from '@/lib/calendar';
import { useAppointmentAction, useQueuePosition } from './api';
import { dateBlock, relativeDay } from './when';

/** Statuts vus par le patient (formulés pour lui, pas pour le cabinet) : couleur ; texte dans Messages. */
export const PATIENT_STATUS_TONE: Record<AppointmentStatus, Tone> = {
  scheduled: 'warning',
  confirmed: 'success',
  checked_in: 'info',
  in_consultation: 'primary',
  completed: 'neutral',
  cancelled: 'neutral',
  no_show: 'danger',
};

export interface AppointmentLabels {
  doctor: string;
  timezone: string;
  service: string;
  forWhom: string | null;
}

/** Le patient peut confirmer ou annuler tant qu'il n'est pas arrivé au cabinet ET que l'heure n'est pas passée (règles de l'API). */
const CAN_ACT: ReadonlySet<AppointmentStatus> = new Set(['scheduled', 'confirmed']);

export function AppointmentCard({
  appointment: a,
  labels,
  highlight = false,
}: {
  appointment: AppointmentDto;
  labels: AppointmentLabels;
  highlight?: boolean;
}) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  // L'écriture arabe est liée : jamais d'espacement entre les lettres.
  const joined = useRtl() ? { letterSpacing: 0 } : null;
  const action = useAppointmentAction();
  const tz = labels.timezone;
  // Heure de référence figée à l'affichage (pas d'horloge lue pendant le rendu).
  const [now] = useState(() => new Date());
  const isPast = new Date(a.startsAt).getTime() <= now.getTime();
  const canAct = CAN_ACT.has(a.status) && !isPast;
  // Resté « à confirmer » ou « confirmé » mais dont l'heure est passée : « Passé ».
  const status =
    CAN_ACT.has(a.status) && isPast
      ? { label: t.appointment.past, tone: 'neutral' as Tone }
      : { label: t.appointment.status[a.status], tone: PATIENT_STATUS_TONE[a.status] };
  const isToday = new Date(a.startsAt).toDateString() === now.toDateString();
  const queue = useQueuePosition(isToday && a.status === 'checked_in' ? a.id : undefined);
  const pending = action.isPending && action.variables?.id === a.id;
  const muted = a.status === 'cancelled' || a.status === 'no_show';
  const time = a.slotId ? formatTime(a.startsAt, tz) : t.appointment.walkIn;
  const block = dateBlock(a.startsAt, tz);
  // Itinéraire vers le cabinet : seulement pour un rendez-vous à venir (pas une fois sur place).
  const upcoming = CAN_ACT.has(a.status) && !isPast;
  const cabinet = useDoctorProfile(upcoming ? a.doctorId : undefined).data?.cabinet;
  const location = cabinet?.location ?? null;
  // Ajout au calendrier du téléphone : rendez-vous à venir avec une heure (pas une visite sans rendez-vous).
  const calendarButton = (light: boolean) =>
    upcoming &&
    a.slotId && (
      <Button
        title={t.appointment.addToCalendar}
        icon="calendar-outline"
        variant={light ? 'outlineLight' : 'secondary'}
        onPress={() =>
          void addToCalendar(
            {
              id: a.id,
              title: `${labels.service} · ${labels.doctor}`,
              startsAt: a.startsAt,
              endsAt: a.endsAt,
              location: [cabinet?.address, cabinet?.city].filter(Boolean).join(', ') || null,
              notes: t.appointment.calendarNotes(labels.forWhom),
            },
            t.appointment.addToCalendar,
          ).catch(() => Alert.alert(t.errors.unexpected))
        }
      />
    );

  const cancel = () =>
    Alert.alert(
      t.appointment.cancelTitle,
      `${labels.service} · ${t.common.at(formatDayLong(a.startsAt, tz), formatTime(a.startsAt, tz))}`,
      [
        { text: t.common.keep, style: 'cancel' },
        {
          text: t.appointment.cancelConfirm,
          style: 'destructive',
          onPress: () => action.mutate({ id: a.id, action: 'cancel', version: a.version }),
        },
      ],
    );

  const feedback = (
    <>
      {a.status === 'checked_in' && queue.data && (
        <Banner
          tone="info"
          title={t.appointment.inWaitingRoom}
          message={queue.data.patientsAhead === 0 ? t.appointment.soon : t.appointment.ahead(queue.data.patientsAhead ?? 0)}
        />
      )}
      {a.status === 'in_consultation' && <Banner tone="success" message={t.appointment.withDoctor} />}
      {action.isError && action.variables?.id === a.id && <Banner tone="danger" message={errorText(action.error)} />}
    </>
  );
  const actions = (light: boolean) =>
    canAct && (
      <View style={{ gap: space.sm, marginTop: space.xs }}>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {a.status === 'scheduled' && (
            <View style={{ flex: 1 }}>
              <Button
                title={t.appointment.confirm}
                variant={light ? 'light' : 'primary'}
                loading={pending && action.variables?.action === 'confirm'}
                onPress={() => action.mutate({ id: a.id, action: 'confirm', version: a.version })}
              />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Button title={t.common.cancel} variant={light ? 'outlineLight' : 'secondary'} disabled={pending} onPress={cancel} />
          </View>
        </View>
        {a.slotId && (
          <Button
            title={t.appointment.change}
            icon="swap-horizontal-outline"
            variant={light ? 'outlineLight' : 'secondary'}
            disabled={pending}
            onPress={() =>
              router.push({
                pathname: '/reserver/deplacer',
                params: {
                  appointmentId: a.id,
                  doctorId: a.doctorId,
                  serviceId: a.appointmentTypeId,
                  startsAt: a.startsAt,
                  slotId: a.slotId,
                },
              })
            }
          />
        )}
      </View>
    );
  const a11y = t.appointment.a11y(labels.service, formatDayLong(a.startsAt, tz), formatTime(a.startsAt, tz));

  if (highlight) {
    return (
      <View accessibilityLabel={a11y} style={s.hero}>
        <View style={s.rowBetween}>
          <Text style={[s.heroEyebrow, joined]}>{t.appointment.next}</Text>
          <View style={s.heroPill}>
            <Text style={s.heroPillText}>{status.label}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: space.lg, alignItems: 'center' }}>
          <View style={s.heroDate}>
            <Text style={s.heroDay}>{block.day}</Text>
            <Text style={[s.heroMonth, joined]}>{block.month}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.heroWhen}>{relativeDay(a.startsAt, tz, t.appointment, now)}</Text>
            <Text style={s.heroTime}>{time}</Text>
            <Text style={s.heroDayLong}>{formatDayLong(a.startsAt, tz)}</Text>
          </View>
        </View>
        <View style={s.heroDivider} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Ionicons name="medkit-outline" size={18} color={colors.onHero} />
          <Text style={s.heroService}>{`${labels.service} · ${labels.doctor}`}</Text>
        </View>
        {labels.forWhom && <Text style={s.heroFor}>{t.common.forWhom(labels.forWhom)}</Text>}
        {feedback}
        {location && <Directions location={location} label={labels.doctor} light />}
        {calendarButton(true)}
        {actions(true)}
      </View>
    );
  }

  return (
    <Card accessibilityLabel={a11y} style={muted ? { opacity: 0.65 } : undefined}>
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={[s.date, muted && { backgroundColor: colors.surfaceMuted }]}>
          <Text style={[s.dateDay, muted && { color: colors.inkMuted }]}>{block.day}</Text>
          <Text style={[s.dateMonth, muted && { color: colors.inkMuted }]}>{block.month}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={s.rowBetween}>
            <AppText variant="small">{formatDayLong(a.startsAt, tz)}</AppText>
            <Badge label={status.label} tone={status.tone} />
          </View>
          <AppText variant="label" style={muted ? { textDecorationLine: 'line-through' } : undefined}>
            {time}
          </AppText>
          <AppText variant="muted">{`${labels.service} · ${labels.doctor}`}</AppText>
          {labels.forWhom && <AppText variant="small">{t.common.forWhom(labels.forWhom)}</AppText>}
        </View>
      </View>
      {feedback}
      {location && <Directions location={location} label={labels.doctor} />}
      {calendarButton(false)}
      {actions(false)}
    </Card>
  );
}

const useS = makeStyles((colors) => ({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  hero: {
    backgroundColor: colors.hero,
    borderRadius: radius.lg + 4,
    padding: space.xl,
    gap: space.md,
    shadowColor: colors.hero,
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  heroEyebrow: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
  heroPill: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 4 },
  heroPillText: { color: colors.onHero, fontSize: 13, fontWeight: '700' },
  heroDate: {
    width: 72,
    height: 80,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroDay: { fontSize: 30, fontWeight: '800', color: colors.primary, lineHeight: 34 },
  heroMonth: { fontSize: 13, fontWeight: '700', color: colors.primary, letterSpacing: 0.5 },
  heroWhen: { color: 'rgba(255,255,255,0.9)', fontSize: 15, fontWeight: '600' },
  heroTime: { color: colors.onHero, fontSize: 34, fontWeight: '800', lineHeight: 40 },
  heroDayLong: { color: 'rgba(255,255,255,0.85)', fontSize: 14 },
  heroDivider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.35)' },
  heroService: { color: colors.onHero, fontSize: 16, fontWeight: '600', flex: 1 },
  heroFor: { color: 'rgba(255,255,255,0.9)', fontSize: 15 },
  date: {
    width: 56,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    alignSelf: 'flex-start',
  },
  dateDay: { fontSize: 22, fontWeight: '800', color: colors.primary },
  dateMonth: { fontSize: 12, fontWeight: '700', color: colors.primary },
}));
