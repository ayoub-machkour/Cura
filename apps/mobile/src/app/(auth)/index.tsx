import { router } from 'expo-router';
import { Image, View } from 'react-native';
import { useT } from '@/i18n';
import { LanguageSwitch } from '@/features/language/LanguageSettings';
import { AppText, Button, Screen } from '@/ui/components';
import { space } from '@/ui/theme';

/** Accueil : se connecter, créer un compte, ou activer avec le code remis au cabinet. */
export default function Welcome() {
  const t = useT();
  return (
    <Screen>
      {/* Avant même de se connecter : choisir sa langue. */}
      <LanguageSwitch />
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: space.md }}>
        <Image
          source={require('../../../assets/brand/logo.png')}
          style={{ width: 64, height: 64 }}
          accessibilityIgnoresInvertColors
          accessible={false}
        />
        <AppText variant="title" style={{ textAlign: 'center' }}>
          Cura
        </AppText>
        <AppText variant="muted" style={{ textAlign: 'center' }}>
          {t.auth.tagline}
        </AppText>
      </View>
      <View style={{ gap: space.md }}>
        <Button title={t.auth.signIn} onPress={() => router.push('/connexion')} />
        <Button title={t.auth.createAccount} variant="secondary" onPress={() => router.push('/inscription')} />
        <Button title={t.auth.haveCode} variant="ghost" onPress={() => router.push('/activation')} />
      </View>
    </Screen>
  );
}
