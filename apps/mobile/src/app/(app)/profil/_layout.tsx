import { Stack } from 'expo-router';
import { useT } from '@/i18n';
import { useTheme } from '@/ui/theme';

export default function ProfileLayout() {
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
      <Stack.Screen name="famille" options={{ title: t.family.title }} />
      <Stack.Screen name="mes-donnees" options={{ title: t.privacy.title }} />
    </Stack>
  );
}
