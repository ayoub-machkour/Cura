import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type TextProps, View, type ViewProps } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRtl, useT } from '@/i18n';
import { makeStyles, type Palette, radius, space, type TextVariant, TOUCH_MIN, useTheme } from './theme';

/**
 * Écran : zone sûre (encoche, barre système), fond, marges communes, et défilement qui amène
 * automatiquement le champ en cours de saisie AU-DESSUS du clavier (Android et iOS).
 */
export function Screen({ children, scroll = true, footer }: { children: ReactNode; scroll?: boolean; footer?: ReactNode }) {
  const styles = useStyles();
  const rtl = useRtl();
  const content = <View style={styles.content}>{children}</View>;
  return (
    // Sens de lecture posé sur chaque écran : les écrans natifs (react-native-screens) n'héritent pas
    // de celui de la vue racine, l'en-tête restait donc de gauche à droite en darija.
    <SafeAreaView testID="screen" style={[styles.screen, { direction: rtl ? 'rtl' : 'ltr' }]} edges={['top', 'left', 'right']}>
      {scroll ? (
        <KeyboardAwareScrollView bottomOffset={space.xl} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          {content}
        </KeyboardAwareScrollView>
      ) : (
        content
      )}
      {footer && <View style={styles.footer}>{footer}</View>}
    </SafeAreaView>
  );
}

export function AppText({ variant = 'body', style, ...props }: TextProps & { variant?: TextVariant }) {
  const { text } = useTheme();
  return (
    <Text
      {...props}
      style={[text[variant], style]}
      accessibilityRole={variant === 'title' || variant === 'heading' ? 'header' : props.accessibilityRole}
    />
  );
}

const buttonColors = (colors: Palette) => ({
  primary: { bg: colors.primary, pressed: colors.primaryPressed, fg: colors.onPrimary, border: colors.primary },
  secondary: { bg: colors.surface, pressed: colors.surfaceMuted, fg: colors.ink, border: colors.borderStrong },
  ghost: { bg: 'transparent', pressed: colors.surfaceMuted, fg: colors.primary, border: 'transparent' },
  danger: { bg: colors.danger, pressed: colors.dangerPressed, fg: colors.onDanger, border: colors.danger },
  /** Sur fond coloré (carte « prochain rendez-vous ») : plein blanc, ou contour clair. */
  light: { bg: colors.surface, pressed: colors.primarySoft, fg: colors.primary, border: colors.surface },
  outlineLight: { bg: 'transparent', pressed: 'rgba(255,255,255,0.15)', fg: colors.onHero, border: 'rgba(255,255,255,0.6)' },
});
export type ButtonVariant = keyof ReturnType<typeof buttonColors>;

/** Flèche « suivant » : vers la gauche en darija (lecture de droite à gauche). */
export function useForwardChevron(): 'chevron-forward' | 'chevron-back' {
  return useRtl() ? 'chevron-back' : 'chevron-forward';
}

/** Bouton : zone tactile ≥ 48, état de chargement qui bloque les doubles appuis. */
export function Button({
  title,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  accessibilityHint,
  icon,
}: {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
  /** Icône décorative avant le texte (le nom accessible reste le texte). */
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const v = buttonColors(colors)[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? v.pressed : v.bg, borderColor: v.border, opacity: inactive && !loading ? 0.5 : 1 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={v.fg} />
      ) : (
        <View style={styles.buttonContent}>
          {icon && <Ionicons name={icon} size={18} color={v.fg} accessible={false} />}
          <Text style={[styles.buttonText, { color: v.fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Card({ children, style, ...props }: ViewProps) {
  const styles = useStyles();
  return (
    <View {...props} style={[styles.card, style]}>
      {children}
    </View>
  );
}

const toneColors = (colors: Palette) => ({
  neutral: [colors.surfaceMuted, colors.inkMuted],
  primary: [colors.primarySoft, colors.primary],
  success: [colors.successSoft, colors.success],
  warning: [colors.warningSoft, colors.warning],
  danger: [colors.dangerSoft, colors.danger],
  info: [colors.infoSoft, colors.info],
});
export type Tone = keyof ReturnType<typeof toneColors>;

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [bg, fg] = toneColors(colors)[tone];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{label}</Text>
    </View>
  );
}

/** Message (erreur, information, succès) annoncé par les lecteurs d'écran. */
export function Banner({
  tone = 'info',
  title,
  message,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  message: string;
}) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const [bg, fg] = toneColors(colors)[tone];
  return (
    <View
      accessibilityRole={tone === 'danger' ? 'alert' : 'summary'}
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: bg }]}
    >
      {title && <Text style={[text.label, { color: fg }]}>{title}</Text>}
      <Text style={[text.muted, { color: colors.ink }]}>{message}</Text>
    </View>
  );
}

export function Loading({ label }: { label?: string }) {
  const { colors } = useTheme();
  const t = useT();
  const styles = useStyles();
  return (
    <View style={styles.center} accessibilityLabel={label ?? t.common.loading} accessibilityRole="progressbar">
      <ActivityIndicator color={colors.primary} size="large" />
    </View>
  );
}

export function EmptyState({ title, message }: { title: string; message?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.empty}>
      <AppText variant="label">{title}</AppText>
      {message && (
        <AppText variant="muted" style={{ textAlign: 'center' }}>
          {message}
        </AppText>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.canvas },
  scroll: { flexGrow: 1 },
  content: { flex: 1, padding: space.lg, gap: space.lg },
  footer: { padding: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface },
  button: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 16, fontWeight: '600' },
  buttonContent: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.sm,
  },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2 },
  badgeText: { fontSize: 13, fontWeight: '600' },
  banner: { borderRadius: radius.md, padding: space.md, gap: space.xs },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl },
  empty: { alignItems: 'center', gap: space.sm, padding: space.xxl },
}));
