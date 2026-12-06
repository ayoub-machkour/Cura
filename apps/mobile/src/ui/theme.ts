/**
 * Jetons de design de l'application patient, même palette que l'application cabinet, en clair
 * et en sombre. Les composants utilisent ces noms sémantiques, jamais des couleurs brutes :
 *
 *   const { colors, text } = useTheme();                 // dans un composant
 *   const useStyles = makeStyles((c) => ({ … c.surface … })); // feuille de style par thème
 *
 * Le thème suit le téléphone, ou le choix fait dans le Profil (Appearance.setColorScheme).
 */
import { useMemo } from 'react';
import { StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';
import { useRtl } from '@/i18n';

const light = {
  canvas: '#F6F7F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F1F3F5',
  border: '#E3E6EA',
  borderStrong: '#CFD4DA',
  ink: '#17202A',
  inkMuted: '#5B6672',
  inkSubtle: '#8A949E',
  primary: '#0F766E',
  primaryPressed: '#0B5F58',
  primarySoft: '#E6F4F2',
  onPrimary: '#FFFFFF',
  danger: '#C62828',
  dangerPressed: '#A51F1F',
  dangerSoft: '#FDECEC',
  onDanger: '#FFFFFF',
  warning: '#B45309',
  warningSoft: '#FEF3E2',
  success: '#15803D',
  successSoft: '#E8F6ED',
  info: '#1D4ED8',
  infoSoft: '#E8EFFF',
  /** Carte mise en avant (prochain rendez-vous, « Réserver ») et son texte. */
  hero: '#0F766E',
  onHero: '#FFFFFF',
  /** Voile sous une fenêtre ou un message. */
  scrim: 'rgba(16,24,40,0.45)',
};

export type Palette = typeof light;

/**
 * Sombre : fond gris bleuté (pas de noir pur, moins fatigant), surfaces plus claires que le fond
 * pour marquer la profondeur, couleurs d'accent éclaircies pour rester lisibles (contraste AA) ;
 * le texte des boutons colorés devient foncé.
 */
const dark: Palette = {
  canvas: '#0E1216',
  surface: '#151A20',
  surfaceMuted: '#1C2229',
  border: '#283039',
  borderStrong: '#36404B',
  ink: '#E7EBEF',
  inkMuted: '#A4AEB9',
  inkSubtle: '#7C8794',
  primary: '#2FB5A7',
  primaryPressed: '#26968A',
  primarySoft: '#11302D',
  onPrimary: '#04221F',
  danger: '#EF6B6B',
  dangerPressed: '#D85656',
  dangerSoft: '#3A1C1E',
  onDanger: '#2A0909',
  warning: '#F2A33A',
  warningSoft: '#36280F',
  success: '#4CC282',
  successSoft: '#12301F',
  info: '#7EA4FF',
  infoSoft: '#18233F',
  // Teal profond : le texte blanc reste lisible (le teal clair des accents ne le permettrait pas).
  hero: '#115E59',
  onHero: '#FFFFFF',
  scrim: 'rgba(0,0,0,0.6)',
};

export const palettes = { light, dark } as const;

/** Vert de la marque (logo, icône) : identique dans les deux thèmes. */
export const BRAND = '#0F766E';

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 14, pill: 999 } as const;

/**
 * Tailles de texte : lisibles pour tous les âges (base 16, jamais en dessous de 13).
 * Alignement au DÉBUT de la ligne : React Native inverse lui-même « left » et « right » d'un texte
 * dans une mise en page de droite à gauche (direction: 'rtl'). « left » = à gauche en français,
 * à DROITE en darija. (Écrire « right » en darija renvoyait le texte à gauche, contre les icônes.)
 */
function textStyles(c: Palette, _rtl: boolean) {
  const textAlign = 'left' as const;
  return {
    title: { fontSize: 26, fontWeight: '700' as const, color: c.ink, textAlign },
    heading: { fontSize: 19, fontWeight: '600' as const, color: c.ink, textAlign },
    body: { fontSize: 16, color: c.ink, textAlign },
    label: { fontSize: 15, fontWeight: '600' as const, color: c.ink, textAlign },
    muted: { fontSize: 15, color: c.inkMuted, textAlign },
    small: { fontSize: 13, color: c.inkMuted, textAlign },
  };
}
export type TextVariant = keyof ReturnType<typeof textStyles>;

const theme = (dark: boolean, rtl: boolean) => {
  const colors = dark ? palettes.dark : palettes.light;
  return { dark, rtl, colors, text: textStyles(colors, rtl) };
};
export type Theme = ReturnType<typeof theme>;
const themes = {
  'light-ltr': theme(false, false),
  'light-rtl': theme(false, true),
  'dark-ltr': theme(true, false),
  'dark-rtl': theme(true, true),
};

export function useTheme(): Theme {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return themes[`${scheme}-${useRtl() ? 'rtl' : 'ltr'}`];
}

/**
 * Feuille de style qui dépend du thème : créée une fois par thème, puis réutilisée.
 *   const useStyles = makeStyles((c) => ({ card: { backgroundColor: c.surface } }));
 *   const styles = useStyles();
 */
type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function makeStyles<T extends NamedStyles<T>>(factory: (c: Palette, t: Theme['text']) => T & NamedStyles<T>) {
  const cache = new Map<Theme, T>();
  return function useStyles(): T {
    const theme = useTheme();
    return useMemo(() => {
      let styles = cache.get(theme);
      if (!styles) {
        styles = StyleSheet.create(factory(theme.colors, theme.text));
        cache.set(theme, styles);
      }
      return styles;
    }, [theme]);
  };
}

/** Zone tactile minimale (recommandations Android et iOS). */
export const TOUCH_MIN = 48;
