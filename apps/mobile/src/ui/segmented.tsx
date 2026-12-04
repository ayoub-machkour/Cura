import { Pressable, ScrollView, Text, View } from 'react-native';
import { makeStyles, radius, space, useTheme } from './theme';

interface Option<T extends string> {
  value: T;
  label: string;
}

/**
 * Choix côte à côte : onglets (ex. « À venir » / « Historique »), ou réglage exclusif
 * (`label` fourni : annoncé comme un groupe de boutons radio, ex. l'apparence).
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
}) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  return (
    <View accessibilityRole={label ? 'radiogroup' : 'tablist'} accessibilityLabel={label} style={styles.segmented}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole={label ? 'radio' : 'tab'}
            accessibilityLabel={o.label}
            accessibilityState={label ? { checked: selected } : { selected }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[text.small, styles.segmentText, selected && { color: colors.primary }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Pastilles de filtre défilant horizontalement (ex. une par membre de la famille). */
export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  return (
    // flexGrow 0 : sans cela, un ScrollView s'étire sur toute la hauteur libre (pastilles géantes quand la liste est courte).
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll} contentContainerStyle={styles.chips}>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.chips}>
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityLabel={o.label}
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(o.value)}
              style={[styles.chip, selected && styles.chipSelected]}
            >
              <Text style={[text.small, styles.chipText, selected && { color: colors.onPrimary }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  segmented: { flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.md, padding: 3 },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  segmentSelected: { backgroundColor: colors.surface },
  segmentText: { fontWeight: '600', color: colors.inkMuted },
  chipsScroll: { flexGrow: 0, flexShrink: 0 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chip: {
    minHeight: 36,
    alignSelf: 'center',
    paddingHorizontal: space.lg,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontWeight: '600', color: colors.ink },
}));
