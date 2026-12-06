import Ionicons from '@expo/vector-icons/Ionicons';
import type { AppointmentDto } from '@cura/shared';
import { formatDayLong, unreadBadge } from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AppointmentCard, type AppointmentLabels } from '@/features/appointments/AppointmentCard';
import { type Scope, useAppointmentLabels, useMyAppointments, useMyRecord } from '@/features/appointments/api';
import { groupByPerson, type Person, peopleOf } from '@/features/appointments/people';
import { useFamily } from '@/features/booking/api';
import { useUnreadCount } from '@/features/notifications/api';
import { WaitlistSection } from '@/features/waitlist/WaitlistSection';
import { type Messages, useT } from '@/i18n';
import { useUser } from '@/lib/session';
import { AppText, Banner, EmptyState, Loading, Screen, useForwardChevron } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips, Segmented } from '@/ui/segmented';
import { makeStyles, radius, space, useTheme } from '@/ui/theme';

const ALL = 'all';
const TZ = 'Africa/Casablanca';

/**
 * Accueil : les rendez-vous de chaque personne de la famille dans SA section (jamais mélangés),
 * le prochain de chacun en évidence. Les rendez-vous annulés n'y figurent pas : ils n'ont plus
 * rien à faire pour le patient et encombraient l'écran (le cabinet garde, lui, tout l'historique).
 */
export default function Home() {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const user = useUser();
  const me = useMyRecord();
  const family = useFamily();
  const unread = useUnreadCount().data?.count ?? 0;
  const [scope, setScope] = useState<Scope>('upcoming');
  const [who, setWho] = useState<string>(ALL);
  const appointments = useMyAppointments(scope);
  const label = useAppointmentLabels(appointments.data ?? []);

  // Identité connue dès la session : ses propres rendez-vous ne passent jamais pour ceux d'un proche.
  const self = user.patientId ? { id: user.patientId, firstName: me.data?.firstName ?? t.common.me } : null;
  const people = peopleOf(self, family.data ?? [], { me: t.common.me, aRelative: t.common.aRelative, relation: t.relation });
  const hasFamily = people.length > 1;
  const selected = people.find((p) => p.id === who);
  const items = (appointments.data ?? []).filter((a) => a.status !== 'cancelled' && (!selected || a.patientId === selected.id));
  const groups = groupByPerson(items, people, t.common.aRelative);
  const bellLabel = t.home.openNotifications(unread > 0 ? unreadBadge(unread) : null, unread);
  const scopes = [
    { value: 'upcoming', label: t.home.upcoming },
    { value: 'past', label: t.home.past },
  ] as const;

  return (
    <Screen>
      <View style={s.header}>
        {/* Chaque ligne à la largeur de son texte, posée au DÉBUT de la ligne : à droite en arabe,
            loin de la cloche (l'alignement du texte seul n'y suffit pas sous Android). */}
        <View style={{ flex: 1, gap: 2, alignItems: 'flex-start' }}>
          <AppText variant="small" style={{ textTransform: 'capitalize' }}>
            {formatDayLong(new Date(), TZ)}
          </AppText>
          <AppText variant="title">{t.home.hello(me.data?.firstName ?? null)}</AppText>
          <AppText variant="muted">{hasFamily ? t.home.subtitleFamily : t.home.subtitle}</AppText>
        </View>
        {/* Le profil est déjà dans la barre du bas : en haut, la cloche (comme les applications usuelles). */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bellLabel}
          onPress={() => router.navigate('/notifications')}
          hitSlop={8}
          style={({ pressed }) => [s.bell, pressed && { opacity: 0.8 }]}
        >
          <Ionicons name={unread > 0 ? 'notifications' : 'notifications-outline'} size={24} color={colors.primary} />
          {unread > 0 && (
            <View style={s.bellBadge}>
              <Text style={s.bellBadgeText}>{unreadBadge(unread)}</Text>
            </View>
          )}
        </Pressable>
      </View>

      <BookAction onPress={() => router.navigate('/reserver')} />
      <WaitlistSection />

      {hasFamily && (
        <Chips
          label={t.home.showFor}
          options={[{ value: ALL, label: t.home.everyone }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
          value={selected ? who : ALL}
          onChange={setWho}
        />
      )}
      <Segmented options={scopes} value={scope} onChange={setScope} />

      {appointments.isPending ? (
        <Loading />
      ) : appointments.isError ? (
        <Banner tone="danger" message={errorText(appointments.error)} />
      ) : groups.length === 0 ? (
        <EmptyState title={emptyTitle(scope, selected, t)} message={scope === 'upcoming' ? t.home.emptyUpcomingHint : undefined} />
      ) : (
        <View style={{ gap: space.xl }}>
          {groups.map((g) => (
            <PersonSection
              key={g.person.id}
              person={g.person}
              // Un seul compte sans proche, ou une seule personne choisie : pas d'en-tête redondant.
              showHeader={hasFamily && !selected}
              appointments={g.appointments}
              highlightFirst={scope === 'upcoming'}
              label={label}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}

/** Action principale : bandeau large, toujours en haut de l'accueil. */
function BookAction({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const chevron = useForwardChevron();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t.home.book}
      accessibilityHint={t.home.bookHint}
      onPress={onPress}
      style={({ pressed }) => [s.book, pressed && { opacity: 0.9 }]}
    >
      <View style={s.bookIcon}>
        <Ionicons name="add" size={26} color={colors.onHero} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.bookTitle}>{t.home.book}</Text>
        <Text style={s.bookSubtitle}>{t.home.bookHint}</Text>
      </View>
      <Ionicons name={chevron} size={22} color={colors.onHero} />
    </Pressable>
  );
}

const useS = makeStyles((colors) => ({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  bell: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadge: {
    position: 'absolute',
    top: -2,
    end: -2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.canvas,
  },
  bellBadgeText: { color: colors.onDanger, fontSize: 11, fontWeight: '800' },
  book: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.hero,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  bookIcon: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookTitle: { color: colors.onHero, fontSize: 17, fontWeight: '700' },
  bookSubtitle: { color: 'rgba(255,255,255,0.85)', fontSize: 13 },
}));

function emptyTitle(scope: Scope, person: Person | undefined, t: Messages): string {
  const firstName = !person || person.relation === null ? null : person.firstName;
  return scope === 'upcoming' ? t.home.emptyUpcoming(firstName) : t.home.emptyPast(firstName);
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
  const { colors } = useTheme();
  const t = useT();
  return (
    <View accessibilityLabel={t.home.sectionOf(person.name)} style={{ gap: space.md }}>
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
