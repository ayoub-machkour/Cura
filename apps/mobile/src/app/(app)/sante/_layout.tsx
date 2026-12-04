import { Stack } from 'expo-router';
import { useT } from '@/i18n';
import { useTheme } from '@/ui/theme';

export default function HealthLayout() {
  const { colors } = useTheme();
  const t = useT();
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
      <Stack.Screen name="element" options={{ title: t.health.profile }} />
      <Stack.Screen name="habitudes" options={{ title: t.health.lifestyle }} />
      <Stack.Screen name="mesure" options={{ title: t.health.newMeasurement }} />
      <Stack.Screen name="document" options={{ title: t.health.newDocument }} />
    </Stack>
  );
}
