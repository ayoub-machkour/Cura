import '@/lib/zod-locale';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProviders, useSession } from '@/lib/session';
import { Loading } from '@/ui/components';
import { LaunchScreen } from '@/ui/LaunchScreen';
import { colors } from '@/ui/theme';

/**
 * Deux zones : non connecté (accueil, connexion, inscription, activation) et connecté (onglets).
 * Les routes protégées d'Expo Router redirigent automatiquement selon la session.
 */
function RootNavigator() {
  const { state } = useSession();
  const loading = state.status === 'loading';
  return (
    <>
      {loading ? <Loading label="Ouverture de votre espace…" /> : <Routes signedIn={state.status === 'signedIn'} />}
      {/* Logo animé au lancement, par-dessus, jusqu'à ce que la session soit ouverte. */}
      <LaunchScreen ready={!loading} />
    </>
  );
}

function Routes({ signedIn }: { signedIn: boolean }) {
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
