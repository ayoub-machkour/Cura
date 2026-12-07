import Ionicons from '@expo/vector-icons/Ionicons';
import {
  describeNotification,
  formatTimeAgo,
  labelsFor,
  type NotificationDto,
  type NotificationKindValue,
  paymentSummary,
  unreadBadge,
} from '@cura/shared';
import { router, useFocusEffect } from 'expo-router';
import { type ComponentProps, useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useDoctors } from '@/features/booking/api';
import { useMarkAllRead, useMarkRead, useNotificationHistory, useUnreadCount } from '@/features/notifications/api';
import { useUser } from '@/lib/session';
import { AppText, Banner, Button, EmptyState, Loading, Screen } from '@/ui/components';
import { useLocale, useT } from '@/i18n';
import { errorText } from '@/ui/errors';
import { makeStyles, type Palette, radius, space, useTheme } from '@/ui/theme';

const DEFAULT_TZ = 'Africa/Casablanca';

type IconName = ComponentProps<typeof Ionicons>['name'];
function look(kind: NotificationKindValue, colors: Palette): { icon: IconName; fg: string; bg: string } {
  if (kind.startsWith('cancelled')) return { icon: 'close-circle-outline', fg: colors.warning, bg: colors.warningSoft };
  if (kind.startsWith('confirmed')) return { icon: 'checkmark-circle-outline', fg: colors.success, bg: colors.successSoft };
  if (kind.startsWith('document') || kind === 'medical_document_written')
    return { icon: 'document-text-outline', fg: colors.info, bg: colors.infoSoft };
  if (kind === 'visit_summary_written') return { icon: 'medkit-outline', fg: colors.info, bg: colors.infoSoft };
  if (kind === 'payment_received') return { icon: 'cash-outline', fg: colors.success, bg: colors.successSoft };
  return { icon: 'calendar-outline', fg: colors.primary, bg: colors.primarySoft };
}

/**
 * Notifications : tout ce que le cabinet a fait sur les rendez-vous de la famille (nouveau
 * rendez-vous, contrôle fixé par le médecin, confirmation, annulation), du plus récent au plus ancien.
 */
export default function Notifications() {
  const s = useS();
  const t = useT();
  const history = useNotificationHistory();
  const unread = useUnreadCount().data?.count ?? 0;
  const markAll = useMarkAllRead();
  const items = history.data?.pages.flatMap((p) => p.data) ?? [];
  // Chaque ouverture de l'onglet montre l'état à jour (en plus du temps réel).
  const { refetch } = history;
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  return (
    <Screen>
      <View style={{ gap: space.xs }}>
        <AppText variant="title">{t.notifications.title}</AppText>
        <AppText variant="muted">{unread === 0 ? t.notifications.allRead : t.notifications.unread(unreadBadge(unread), unread)}</AppText>
      </View>
      {unread > 0 && (
        <Button title={t.notifications.markAll} variant="secondary" loading={markAll.isPending} onPress={() => markAll.mutate()} />
      )}

      {history.isPending ? (
        <Loading />
      ) : history.isError ? (
        <Banner tone="danger" message={errorText(history.error)} />
      ) : items.length === 0 ? (
        <EmptyState title={t.notifications.empty} message={t.notifications.emptyHint} />
      ) : (
        <View style={s.list}>
          {items.map((n, i) => (
            <Item key={n.id} n={n} last={i === items.length - 1} />
          ))}
        </View>
      )}
      {history.hasNextPage && (
        <Button
          title={t.common.seeMore}
          variant="ghost"
          loading={history.isFetchingNextPage}
          onPress={() => void history.fetchNextPage()}
        />
      )}
    </Screen>
  );
}

function Item({ n, last }: { n: NotificationDto; last: boolean }) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const user = useUser();
  const doctor = useDoctors().data?.find((d) => d.id === n.doctorId);
  const markRead = useMarkRead();
  const locale = useLocale();
  const tz = doctor?.timezone ?? DEFAULT_TZ;
  const { title, body } = describeNotification(n, {
    who: n.patient.firstName,
    forSelf: n.patient.id === user.patientId,
    tz,
    doctor: doctor ? t.common.doctor(doctor.lastName) : undefined,
    category: n.document
      ? labelsFor(locale).documentCategory[n.document.category]
      : n.medicalDocument
        ? labelsFor(locale).medicalDocumentKind[n.medicalDocument.kind]
        : undefined,
    payment: n.payment ? paymentSummary(n.payment) : undefined,
  });
  const { icon, fg, bg } = look(n.kind, colors);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${n.read ? '' : 'Non lue. '}${title}. ${body}`}
      accessibilityHint={
        n.document || n.medicalDocument
          ? t.notifications.opensDocuments
          : n.consultationId
            ? t.notifications.opensVisits
            : n.payment
              ? undefined
              : t.notifications.opensAppointments
      }
      onPress={() => {
        if (!n.read) markRead.mutate(n.id);
        // Document : les documents de la personne concernée ; rendez-vous : l'accueil.
        if (n.document || n.medicalDocument) router.navigate({ pathname: '/sante', params: { vue: 'documents', personne: n.patient.id } });
        else if (n.consultationId) router.navigate({ pathname: '/sante', params: { vue: 'consultations', personne: n.patient.id } });
        else if (!n.payment) router.navigate('/'); // règlement : le texte dit tout, on reste ici
      }}
      style={({ pressed }) => [s.item, !last && s.separator, !n.read && s.unread, pressed && { backgroundColor: colors.surfaceMuted }]}
    >
      <View style={[s.icon, { backgroundColor: bg }]}>
        <Ionicons name={icon} size={22} color={fg} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="label" style={n.read ? { fontWeight: '500' } : undefined}>
          {title}
        </AppText>
        <AppText variant="muted">{body}</AppText>
        <AppText variant="small" style={n.read ? undefined : { color: colors.primary, fontWeight: '600' }}>
          {formatTimeAgo(n.createdAt, tz)}
        </AppText>
      </View>
      {!n.read && <View style={s.dot} />}
    </Pressable>
  );
}

const useS = makeStyles((colors) => ({
  list: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, padding: space.lg },
  separator: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  unread: { backgroundColor: colors.primarySoft },
  icon: { borderRadius: radius.pill, padding: space.sm },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary, marginTop: space.sm },
}));
