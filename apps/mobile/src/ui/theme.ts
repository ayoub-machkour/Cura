/**
 * Jetons de design de l'application patient — même palette que l'application cabinet.
 * Les composants utilisent ces noms sémantiques, jamais des couleurs brutes.
 */
export const colors = {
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
  dangerSoft: '#FDECEC',
  warning: '#B45309',
  warningSoft: '#FEF3E2',
  success: '#15803D',
  successSoft: '#E8F6ED',
  info: '#1D4ED8',
  infoSoft: '#E8EFFF',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 14, pill: 999 } as const;

/** Tailles de texte : lisibles pour tous les âges (base 16, jamais en dessous de 13). */
export const text = {
  title: { fontSize: 26, fontWeight: '700' as const, color: colors.ink },
  heading: { fontSize: 19, fontWeight: '600' as const, color: colors.ink },
  body: { fontSize: 16, color: colors.ink },
  label: { fontSize: 15, fontWeight: '600' as const, color: colors.ink },
  muted: { fontSize: 15, color: colors.inkMuted },
  small: { fontSize: 13, color: colors.inkMuted },
} as const;

/** Zone tactile minimale (recommandations Android et iOS). */
export const TOUCH_MIN = 48;
