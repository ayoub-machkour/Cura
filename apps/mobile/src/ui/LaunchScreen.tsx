/**
 * Lancement : prend le relais de l'écran natif (même logo, même place, même fond) puis anime
 * le logo pendant l'ouverture de la session, et s'efface quand l'application est prête.
 *
 * - En attente : le logo « respire » doucement (pas d'écran figé si le réseau est lent).
 * - Prêt : pulsation, onde verte, nom « Cura », puis fondu (environ une seconde).
 * - « Réduire les animations » activé sur le téléphone : simple fondu.
 * Purement visuel : ignoré par les lecteurs d'écran, ne capte aucun toucher.
 */
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, useColorScheme } from 'react-native';

// Taille du logo dans l'écran natif : image de 200 dp dont le logo occupe 52 % (assets/brand/splash.svg).
const LOGO_SIZE = 104;
const BACKGROUND = { light: '#F6F7F9', dark: '#0E1216' } as const;
const PRIMARY = '#0F766E';

// Au chargement du module : l'écran natif reste affiché jusqu'à ce que celui-ci soit en place.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export function LaunchScreen({ ready }: { ready: boolean }) {
  const scheme = useColorScheme();
  const [done, setDone] = useState(false);
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const [scale] = useState(() => new Animated.Value(1));
  const [ring] = useState(() => new Animated.Value(0));
  const [name] = useState(() => new Animated.Value(0));
  const [fade] = useState(() => new Animated.Value(1));

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => setReduceMotion(false));
  }, []);

  // En attente de la session : respiration lente, en boucle.
  useEffect(() => {
    if (ready || reduceMotion !== false) return;
    const breathe = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.04, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    breathe.start();
    return () => breathe.stop();
  }, [ready, reduceMotion, scale]);

  // Prêt : sortie animée, puis l'écran disparaît de l'arbre.
  useEffect(() => {
    if (!ready || reduceMotion === null) return;
    const finish = () => setDone(true);
    if (reduceMotion) {
      Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true }).start(finish);
      return;
    }
    Animated.sequence([
      Animated.parallel([
        Animated.sequence([
          Animated.timing(scale, { toValue: 1.12, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          Animated.spring(scale, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }),
        ]),
        Animated.timing(ring, { toValue: 1, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(name, { toValue: 1, duration: 420, delay: 160, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]),
      Animated.delay(180),
      Animated.parallel([
        Animated.timing(fade, { toValue: 0, duration: 320, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        Animated.timing(scale, { toValue: 0.92, duration: 320, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]),
    ]).start(finish);
  }, [ready, reduceMotion, fade, name, ring, scale]);

  if (done) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // Visible dès le premier rendu : alors seulement l'écran natif se retire (aucun saut).
      onLayout={() => SplashScreen.hide()}
      style={[styles.overlay, { backgroundColor: BACKGROUND[scheme === 'dark' ? 'dark' : 'light'], opacity: fade }]}
    >
      <Animated.View
        style={[
          styles.ring,
          {
            opacity: ring.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.35, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 2.4] }) }],
          },
        ]}
      />
      <Animated.View style={{ transform: [{ scale }] }}>
        <Image source={require('../../assets/brand/logo.png')} style={styles.logo} />
      </Animated.View>
      <Animated.Text
        style={[
          styles.name,
          { color: scheme === 'dark' ? '#E6EAEE' : '#17202A' },
          { opacity: name, transform: [{ translateY: name.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] },
        ]}
      >
        Cura
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  logo: { width: LOGO_SIZE, height: LOGO_SIZE },
  ring: {
    position: 'absolute',
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    borderRadius: LOGO_SIZE / 4,
    borderWidth: 2,
    borderColor: PRIMARY,
  },
  // Sous le logo, sans le décaler : le logo reste exactement à la place de celui de l'écran natif.
  name: { position: 'absolute', top: '50%', marginTop: LOGO_SIZE / 2 + 20, fontSize: 28, fontWeight: '700', letterSpacing: 0.5 },
});
