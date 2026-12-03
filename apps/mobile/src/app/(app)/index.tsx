import Ionicons from '@expo/vector-icons/Ionicons';
import type { AppointmentDto } from '@cura/shared';
import { formatDayLong, unreadBadge } from '@cura/shared';
import { router } from 'expo-router';
import type { ComponentProps } from 'react';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppointmentCard, type AppointmentLabels } from '@/features/appointments/AppointmentCard';
import { type Scope, useAppointmentLabels, useMyAppointments, useMyRecord } from '@/features/appointments/api';
import { groupByPerson, type Person, peopleOf } from '@/features/appointments/people';
import { useFamily } from '@/features/booking/api';
import { useUnreadCount } from '@/features/notifications/api';
import { useUser } from '@/lib/session';
import { AppText, Banner, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips, Segmented } from '@/ui/segmented';
import { colors, radius, space } from '@/ui/theme';

const ALL = 'all';
const SCOPES = [
  { value: 'upcoming', label: 'À venir' },
  { value: 'past', label: 'Historique' },
] as const;
const TZ = 'Africa/Casablanca';

/**
 * Accueil : les rendez-vous de chaque personne de la famille dans SA section (jamais mélangés),
 * le prochain de chacun en évidence. Les rendez-vous annulés ne prennent pas la place des
 * rendez-vous actifs : ils sont repliés en bas, affichables d'un geste.
 */
export default function Home() {
  const user = useUser();
  const me = useMyRecord();
  const family = useFamily();
  const unread = useUnreadCount().data?.count ?? 0;
  const [scope, setScope] = useState<Scope>('upcoming');
  const [who, setWho] = useState<string>(ALL);
  const [showCancelled, setShowCancelled] = useState(false);
  const appointments = useMyAppointments(scope);
  const label = useAppointmentLabels(appointments.data ?? []);

  // Identité connue dès la session : ses propres rendez-vous ne passent jamais pour ceux d'un proche.
  const self = user.patientId ? { id: user.patientId, firstName: me.data?.firstName ?? 'Moi' } : null;
  const people = peopleOf(self, family.data ?? []);
  const hasFamily = people.length > 1;
  const selected = people.find((p) => p.id === who);
  const mine = (appointments.data ?? []).filter((a) => !selected || a.patientId === selected.id);
  // À venir : les annulés sont repliés (ils ne doivent pas noyer les rendez-vous actifs).
  const cancelled = scope === 'upcoming' ? mine.filter((a) => a.status === 'cancelled') : [];
  const active = mine.filter((a) => scope !== 'upcoming' || a.status !== 'cancelled');
  // Annulés affichés à la demande, APRÈS les rendez-vous actifs : le « prochain » reste un vrai rendez-vous.
  const items = showCancelled ? [...active, ...cancelled] : active;
  const groups = groupByPerson(items, people);
  const foldLabel = showCancelled ? 'Masquer les rendez-vous annulés' : `Afficher les rendez-vous annulés (${cancelled.length})`;

  return (
    <Screen>
      <View style={s.header}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="small" style={{ textTransform: 'capitalize' }}>
            {formatDayLong(new Date(), TZ)}
          </AppText>
          <AppText variant="title">{me.data ? `Bonjour ${me.data.firstName}` : 'Bonjour'}</AppText>
          <AppText variant="muted">{hasFamily ? 'Vos rendez-vous et ceux de vos proches.' : 'Vos rendez-vous.'}</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mon profil"
          onPress={() => router.navigate('/profil')}
          style={({ pressed }) => [s.avatar, pressed && { opacity: 0.8 }]}
        >
          <Text style={s.avatarText}>{(me.data?.firstName ?? '?').charAt(0).toUpperCase()}</Text>
        </Pressable>
      </View>

      <View style={{ flexDirection: 'row', gap: space.md }}>
        <QuickAction
          primary
          icon="add-circle-outline"
          title="Prendre rendez-vous"
          subtitle="En quelques secondes"
          onPress={() => router.navigate('/reserver')}
        />
        <QuickAction
          icon="notifications-outline"
          title="Mes notifications"
          subtitle={unread > 0 ? `${unreadBadge(unread)} non lue${unread > 1 ? 's' : ''}` : 'Tout est lu'}
          badge={unread > 0 ? unreadBadge(unread) : undefined}
          onPress={() => router.navigate('/notifications')}
        />
      </View>

      {hasFamily && (
        <Chips
          label="Afficher les rendez-vous de"
          options={[{ value: ALL, label: 'Tout le monde' }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
          value={selected ? who : ALL}
          onChange={setWho}
        />
      )}
      <Segmented options={SCOPES} value={scope} onChange={setScope} />

      {appointments.isPending ? (
        <Loading />
      ) : appointments.isError ? (
        <Banner tone="danger" message={errorText(appointments.error)} />
      ) : groups.length === 0 ? (
        <EmptyState
          title={emptyTitle(scope, selected)}
          message={scope === 'upcoming' ? 'Réservez en quelques secondes, pour vous ou un proche.' : undefined}
        />
      ) : (
        <View style={{ gap: space.xl }}>
          {groups.map((g) => (
            <PersonSection
              key={g.person.id}
              person={g.person}
              // Un seul compte sans proche, ou une seule personne choisie : pas d'en-tête redondant.
              showHeader={hasFamily && !selected}
              appointments={g.appointments}
              // Le « prochain » est toujours un rendez-vous actif, jamais un annulé.
              highlightFirst={scope === 'upcoming' && g.appointments[0]?.status !== 'cancelled'}
              label={label}
            />
          ))}
        </View>
      )}

      {cancelled.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={foldLabel}
          onPress={() => setShowCancelled((v) => !v)}
          style={({ pressed }) => [s.fold, pressed && { backgroundColor: colors.surfaceMuted }]}
        >
          <Ionicons name={showCancelled ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.inkMuted} />
          <AppText variant="muted">{foldLabel}</AppText>
        </Pressable>
      )}
    </Screen>
  );
}

type IconName = ComponentProps<typeof Ionicons>['name'];
function QuickAction({
  icon,
  title,
  subtitle,
  badge,
  primary = false,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  badge?: string;
  primary?: boolean;
  onPress: () => void;
}) {
  const fg = primary ? colors.onPrimary : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      onPress={onPress}
      style={({ pressed }) => [s.tile, primary ? s.tilePrimary : s.tileDefault, pressed && { opacity: 0.85 }]}
    >
      <View style={s.rowBetween}>
        <View style={[s.tileIcon, { backgroundColor: primary ? 'rgba(255,255,255,0.2)' : colors.primarySoft }]}>
          <Ionicons name={icon} size={22} color={primary ? colors.onPrimary : colors.primary} />
        </View>
        {badge && (
          <View style={s.tileBadge}>
            <Text style={s.tileBadgeText}>{badge}</Text>
          </View>
        )}
      </View>
      <Text style={[s.tileTitle, { color: fg }]}>{title}</Text>
      <Text style={[s.tileSubtitle, { color: primary ? 'rgba(255,255,255,0.85)' : colors.inkMuted }]}>{subtitle}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  avatarText: { color: colors.primary, fontSize: 20, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  tile: { flex: 1, borderRadius: radius.lg, padding: space.lg, gap: space.xs, minHeight: 120 },
  tilePrimary: { backgroundColor: colors.primary },
  tileDefault: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  tileIcon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  tileTitle: { fontSize: 16, fontWeight: '700' },
  tileSubtitle: { fontSize: 13 },
  tileBadge: { minWidth: 24, borderRadius: radius.pill, backgroundColor: colors.danger, paddingHorizontal: 6, paddingVertical: 2 },
  tileBadgeText: { color: colors.onPrimary, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  fold: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
  },
});

function emptyTitle(scope: Scope, person: Person | undefined): string {
  if (!person || person.relation === null) return scope === 'upcoming' ? 'Aucun rendez-vous à venir' : 'Aucune visite pour le moment';
  return scope === 'upcoming' ? `Aucun rendez-vous à venir pour ${person.firstName}` : `Aucune visite pour ${person.firstName}`;
}

function PersonSection({
  person,
  showHeader,
  appointments,
  highlightFirst,
  label,
}: {
  person: Person;
  showHeader: boolean;
  appointments: AppointmentDto[];
  highlightFirst: boolean;
  label: (a: AppointmentDto) => AppointmentLabels;
}) {
  return (
    <View accessibilityLabel={`Rendez-vous : ${person.name}`} style={{ gap: space.md }}>
      {showHeader && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: radius.pill,
              backgroundColor: colors.primarySoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <AppText variant="label" style={{ color: colors.primary }}>
              {person.firstName.charAt(0).toUpperCase()}
            </AppText>
          </View>
          <View>
            <AppText variant="heading" accessibilityRole="header">
              {person.name}
            </AppText>
            {person.relation && <AppText variant="small">{person.relation}</AppText>}
          </View>
        </View>
      )}
      {appointments.map((a, i) => (
        // La section dit déjà pour qui : pas de « Pour Yasmine » répété sur chaque carte.
        <AppointmentCard key={a.id} appointment={a} labels={{ ...label(a), forWhom: null }} highlight={highlightFirst && i === 0} />
      ))}
    </View>
  );
}
