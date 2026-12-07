import { Stack } from 'expo-router';
import { useT } from '@/i18n';
import { useTheme } from '@/ui/theme';

export default function BookingLayout() {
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
      <Stack.Screen name="index" options={{ title: t.home.book }} />
      <Stack.Screen name="[doctorId]/index" options={{ title: t.booking.titleChooseService }} />
      <Stack.Screen name="[doctorId]/profil" options={{ title: t.doctorProfile.title }} />
      <Stack.Screen name="[doctorId]/[serviceId]" options={{ title: t.booking.titleChooseDate }} />
      <Stack.Screen name="confirmer" options={{ title: t.booking.titleConfirm }} />
      <Stack.Screen name="attente" options={{ title: t.waitlist.title }} />
      <Stack.Screen name="deplacer" options={{ title: t.reschedule.title }} />
    </Stack>
  );
}
