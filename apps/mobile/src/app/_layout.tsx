import '@/lib/zod-locale';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProviders, useSession } from '@/lib/session';
import { Loading } from '@/ui/components';
import { colors } from '@/ui/theme';

/**
 * Deux zones : non connecté (accueil, connexion, inscription, activation) et connecté (onglets).
 * Les routes protégées d'Expo Router redirigent automatiquement selon la session.
 */
function RootNavigator() {
  const { state } = useSession();
  if (state.status === 'loading') return <Loading label="Ouverture de votre espace…" />;
  const signedIn = state.status === 'signedIn';
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <AppProviders>
          <StatusBar style="dark" />
          <RootNavigator />
        </AppProviders>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}
