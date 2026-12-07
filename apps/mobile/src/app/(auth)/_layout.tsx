import { Stack } from 'expo-router';
import { useT } from '@/i18n';
import { useTheme } from '@/ui/theme';

export default function AuthLayout() {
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
      <Stack.Screen name="connexion" options={{ title: t.auth.loginTitle }} />
      <Stack.Screen name="inscription" options={{ title: t.auth.createAccount }} />
      <Stack.Screen name="activation" options={{ title: t.auth.haveCode }} />
      <Stack.Screen name="mot-de-passe" options={{ title: t.auth.forgotTitle }} />
    </Stack>
  );
}
