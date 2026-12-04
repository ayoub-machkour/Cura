import { router } from 'expo-router';
import { Image, View } from 'react-native';
import { AppText, Button, Screen } from '@/ui/components';
import { space } from '@/ui/theme';

/** Accueil : se connecter, créer un compte, ou activer avec le code remis au cabinet. */
export default function Welcome() {
  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center', gap: space.md }}>
        <Image
          source={require('../../../assets/brand/logo.png')}
          style={{ width: 64, height: 64 }}
          accessibilityIgnoresInvertColors
          accessible={false}
        />
        <AppText variant="title">Cura</AppText>
        <AppText variant="muted">
          Prenez rendez-vous avec votre cabinet, pour vous et votre famille, et suivez votre passage en salle d’attente.
        </AppText>
      </View>
      <View style={{ gap: space.md }}>
        <Button title="Se connecter" onPress={() => router.push('/connexion')} />
        <Button title="Créer mon compte" variant="secondary" onPress={() => router.push('/inscription')} />
        <Button title="J’ai un code du cabinet" variant="ghost" onPress={() => router.push('/activation')} />
      </View>
    </Screen>
  );
}
