import '@/lib/zod-locale';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useMemo } from 'react';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { restoreAppearance } from '@/lib/appearance';
import { AppProviders, useSession } from '@/lib/session';
import { Loading } from '@/ui/components';
import { LaunchScreen } from '@/ui/LaunchScreen';
import { useTheme } from '@/ui/theme';

// Apparence choisie dans le Profil, reprise pendant que l'écran de lancement est affiché.
void restoreAppearance();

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
  const { colors } = useTheme();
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

/** Barres de navigation (onglets, en-têtes) aux couleurs du thème clair ou sombre. */
function useNavigationTheme() {
  const { dark, colors } = useTheme();
  return useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.canvas,
        card: colors.surface,
        text: colors.ink,
        border: colors.border,
        notification: colors.danger,
      },
    };
  }, [dark, colors]);
}

export default function RootLayout() {
  const { dark } = useTheme();
  const navigationTheme = useNavigationTheme();
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <ThemeProvider value={navigationTheme}>
          <AppProviders>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <RootNavigator />
          </AppProviders>
        </ThemeProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}
