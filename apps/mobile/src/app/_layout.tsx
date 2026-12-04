import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { restoreLocale, useRtl, useT } from '@/i18n';
import { restoreAppearance } from '@/lib/appearance';
import { AppProviders, useSession } from '@/lib/session';
import { Loading } from '@/ui/components';
import { LaunchScreen } from '@/ui/LaunchScreen';
import { useTheme } from '@/ui/theme';

// Apparence et langue choisies dans le Profil, reprises pendant que l'écran de lancement est affiché.
const preferences = Promise.all([restoreAppearance(), restoreLocale()]);

/**
 * Deux zones : non connecté (accueil, connexion, inscription, activation) et connecté (onglets).
 * Les routes protégées d'Expo Router redirigent automatiquement selon la session.
 */
function RootNavigator() {
  const { state } = useSession();
  const t = useT();
  const rtl = useRtl();
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    void preferences.finally(() => setRestored(true));
  }, []);
  const loading = state.status === 'loading';
  return (
    // Sens de lecture de toute l'application : de droite à gauche en darija (appliqué aussitôt).
    <View testID="app-root" style={{ flex: 1, direction: rtl ? 'rtl' : 'ltr' }}>
      {loading ? <Loading label={t.launch.opening} /> : <Routes signedIn={state.status === 'signedIn'} />}
      {/* Logo animé au lancement, par-dessus, jusqu'à ce que la session et les préférences soient prêtes. */}
      <LaunchScreen ready={!loading && restored} />
    </View>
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
