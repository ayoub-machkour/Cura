import Ionicons from '@expo/vector-icons/Ionicons';
import {
  deriveNotification,
  describeNotification,
  type DocumentAddedEvent,
  labelsFor,
  type NotificationView,
  type RealtimeEnvelope,
} from '@cura/shared';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDoctors, useFamily } from '@/features/booking/api';
import { useMyAppointmentEvents, useMyDocumentEvents } from '@/lib/realtime';
import { useUser } from '@/lib/session';
import { makeStyles, radius, space, useTheme } from '@/ui/theme';
import { getLocale, messages, useT } from '@/i18n';

const VISIBLE_MS = 7000;

/**
 * Alerte en direct, application ouverte : le cabinet vient d'agir sur un rendez-vous de la famille
 * (nouveau rendez-vous, contrôle fixé, confirmation, annulation). Même règle et même texte que
 * l'historique. Toucher l'alerte ouvre les notifications.
 */
export function LiveNotice() {
  const { colors } = useTheme();
  const s = useS();
  const user = useUser();
  const family = useFamily().data;
  const doctors = useDoctors().data;
  const insets = useSafeAreaInsets();
  const [notice, setNotice] = useState<(NotificationView & { id: string }) | null>(null);
  const seen = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onEvent = useCallback(
    (event: RealtimeEnvelope) => {
      const derived = event?.data ? deriveNotification(event.type, event.data) : null;
      if (derived?.audience !== 'patient' || seen.current.has(event.id)) return;
      seen.current.add(event.id);
      const doctor = doctors?.find((d) => d.id === event.data.doctorId);
      const t = messages();
      const who = family?.find((m) => m.patient.id === event.data.patientId)?.patient.firstName ?? t.common.aRelative;
      const text = describeNotification(
        { kind: derived.kind, startsAt: event.data.startsAt },
        {
          who,
          forSelf: event.data.patientId === user.patientId,
          tz: doctor?.timezone ?? 'Africa/Casablanca',
          doctor: doctor ? t.common.doctor(doctor.lastName) : undefined,
        },
      );
      setNotice({ id: event.id, ...text });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setNotice(null), VISIBLE_MS);
    },
    [doctors, family, user.patientId],
  );
  useMyAppointmentEvents(onEvent);

  // Le médecin a ajouté un document (ordonnance, compte rendu…) : catégorie seulement, jamais le titre.
  const onDocument = useCallback(
    (event: DocumentAddedEvent) => {
      if (event.data.uploadedByRole !== 'doctor' || seen.current.has(event.id)) return;
      seen.current.add(event.id);
      const t = messages();
      const who = family?.find((m) => m.patient.id === event.data.patientId)?.patient.firstName ?? t.common.aRelative;
      const text = describeNotification(
        { kind: 'document_added_by_cabinet', startsAt: null },
        {
          who,
          forSelf: event.data.patientId === user.patientId,
          tz: 'Africa/Casablanca',
          category: labelsFor(getLocale()).documentCategory[event.data.category],
        },
      );
      setNotice({ id: event.id, ...text });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setNotice(null), VISIBLE_MS);
    },
    [family, user.patientId],
  );
  useMyDocumentEvents(onDocument);

  const t = useT();
  if (!notice) return null;
  return (
    <View pointerEvents="box-none" style={[s.wrap, { top: insets.top + space.sm }]}>
      <Pressable
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        accessibilityLabel={`${notice.title}. ${notice.body}`}
        onPress={() => {
          setNotice(null);
          router.navigate('/notifications');
        }}
        style={({ pressed }) => [s.card, pressed && { opacity: 0.9 }]}
      >
        <View style={s.icon}>
          <Ionicons name="notifications" size={20} color={colors.onPrimary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>{notice.title}</Text>
          <Text style={s.body}>{notice.body}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t.notifications.closeAlert} hitSlop={12} onPress={() => setNotice(null)}>
          <Ionicons name="close" size={20} color={colors.inkMuted} />
        </Pressable>
      </Pressable>
    </View>
  );
}

const useS = makeStyles((colors) => ({
  wrap: { position: 'absolute', left: space.md, right: space.md, zIndex: 100 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.md,
    borderLeftWidth: 4,
    borderLeftColor: colors.primary,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink },
  body: { fontSize: 14, color: colors.inkMuted },
}));
