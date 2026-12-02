import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';
import { RealtimeProvider } from '@/lib/realtime';
import { colors } from '@/ui/theme';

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
        <Tabs.Screen name="profil" options={{ title: 'Profil', tabBarIcon: icon('person-circle-outline') }} />
      </Tabs>
    </RealtimeProvider>
  );
}
