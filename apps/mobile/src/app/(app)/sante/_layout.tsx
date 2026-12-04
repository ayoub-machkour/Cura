import { Stack } from 'expo-router';
import { useTheme } from '@/ui/theme';

export default function HealthLayout() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.ink },
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.canvas },
        contentStyle: { backgroundColor: colors.canvas },
        headerBackButtonDisplayMode: 'minimal',
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="element" options={{ title: 'Profil santé' }} />
      <Stack.Screen name="habitudes" options={{ title: 'Habitudes de vie' }} />
      <Stack.Screen name="mesure" options={{ title: 'Nouvelle mesure' }} />
      <Stack.Screen name="document" options={{ title: 'Nouveau document' }} />
    </Stack>
  );
}
