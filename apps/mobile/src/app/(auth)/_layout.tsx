import { Stack } from 'expo-router';
import { useTheme } from '@/ui/theme';

export default function AuthLayout() {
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
      <Stack.Screen name="connexion" options={{ title: 'Connexion' }} />
      <Stack.Screen name="inscription" options={{ title: 'Créer mon compte' }} />
      <Stack.Screen name="activation" options={{ title: 'J’ai un code du cabinet' }} />
    </Stack>
  );
}
