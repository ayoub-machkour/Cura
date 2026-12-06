import { unreadBadge } from '@cura/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';
import { useUnreadCount } from '@/features/notifications/api';
import { LiveNotice } from '@/features/notifications/LiveNotice';
import { LocaleSync } from '@/features/language/LocaleSync';
import { PushNotifications } from '@/features/push/PushNotifications';
import { RealtimeProvider } from '@/lib/realtime';
import { useT } from '@/i18n';
import { useTheme } from '@/ui/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];
function icon(name: IconName) {
  // La couleur peut être absente selon le type de navigateur : couleur par défaut du thème.
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={typeof color === 'string' ? color : undefined} size={size} />;
  }
  return TabIcon;
}

export default function AppLayout() {
  return (
    <RealtimeProvider>
      <AppTabs />
      <LiveNotice />
      <PushNotifications />
      <LocaleSync />
    </RealtimeProvider>
  );
}

function AppTabs() {
  const { colors } = useTheme();
  const t = useT();
  // Pastille de l'onglet : non lues, à jour en direct (« 99+ » au-delà).
  const unread = useUnreadCount().data?.count ?? 0;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Pendant la saisie, la barre d'onglets laisse la place au clavier.
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        // Barre du bas identique dans les deux langues : les onglets ne changent jamais de place.
        tabBarStyle: { direction: 'ltr' },
        sceneStyle: { backgroundColor: colors.canvas },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t.tabs.home, tabBarIcon: icon('home-outline') }} />
      {/* Quitter l'onglet remet la réservation au début : on n'y retrouve pas un écran laissé en cours (profil du médecin…). */}
      <Tabs.Screen name="reserver" options={{ title: t.tabs.book, tabBarIcon: icon('calendar-outline'), popToTopOnBlur: true }} />
      <Tabs.Screen name="sante" options={{ title: t.tabs.health, tabBarIcon: icon('heart-outline') }} />
      <Tabs.Screen
        name="notifications"
        options={{
          title: t.tabs.notifications,
          tabBarIcon: icon('notifications-outline'),
          tabBarBadge: unread > 0 ? unreadBadge(unread) : undefined,
          tabBarAccessibilityLabel: unread > 0 ? t.tabs.notificationsUnread(unreadBadge(unread), unread) : t.tabs.notifications,
        }}
      />
      <Tabs.Screen name="profil" options={{ title: t.tabs.profile, tabBarIcon: icon('person-circle-outline'), popToTopOnBlur: true }} />
    </Tabs>
  );
}
