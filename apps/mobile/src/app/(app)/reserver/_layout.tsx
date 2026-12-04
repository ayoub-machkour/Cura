import { Stack } from 'expo-router';
import { useTheme } from '@/ui/theme';

export default function BookingLayout() {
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
      <Stack.Screen name="index" options={{ title: 'Prendre rendez-vous' }} />
      <Stack.Screen name="[doctorId]/index" options={{ title: 'Choisir le soin' }} />
      <Stack.Screen name="[doctorId]/[serviceId]" options={{ title: 'Choisir la date' }} />
      <Stack.Screen name="confirmer" options={{ title: 'Confirmation' }} />
    </Stack>
  );
}
