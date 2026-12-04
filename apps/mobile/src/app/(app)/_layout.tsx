import { unreadBadge } from '@cura/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';
import { useUnreadCount } from '@/features/notifications/api';
import { LiveNotice } from '@/features/notifications/LiveNotice';
import { PushNotifications } from '@/features/push/PushNotifications';
import { RealtimeProvider } from '@/lib/realtime';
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
    </RealtimeProvider>
  );
}

function AppTabs() {
  const { colors } = useTheme();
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
        sceneStyle: { backgroundColor: colors.canvas },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Accueil', tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen name="reserver" options={{ title: 'Réserver', tabBarIcon: icon('calendar-outline') }} />
      <Tabs.Screen name="sante" options={{ title: 'Santé', tabBarIcon: icon('heart-outline') }} />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Notifications',
          tabBarIcon: icon('notifications-outline'),
          tabBarBadge: unread > 0 ? unreadBadge(unread) : undefined,
          tabBarAccessibilityLabel: unread > 0 ? `Notifications, ${unreadBadge(unread)} non lue${unread > 1 ? 's' : ''}` : 'Notifications',
        }}
      />
      <Tabs.Screen name="profil" options={{ title: 'Profil', tabBarIcon: icon('person-circle-outline') }} />
    </Tabs>
  );
}
