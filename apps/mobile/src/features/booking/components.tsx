import Ionicons from '@expo/vector-icons/Ionicons';
import { formatTime, type SlotDto } from '@cura/shared';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useT } from '@/i18n';
import { useForwardChevron } from '@/ui/components';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';
import { type CalendarDay, type Period, PERIODS } from './calendar';

/** Progression du parcours (comme sur un site de réservation de vols). */
export function Steps({ current }: { current: 1 | 2 | 3 | 4 }) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const t = useT();
  const labels = t.booking.steps;
  return (
    <View accessibilityLabel={t.booking.stepOf(current, labels[current - 1] ?? '')} style={styles.steps}>
      {labels.map((label, i) => (
        <View key={label} style={styles.step}>
          <View style={[styles.stepBar, i < current && styles.stepBarDone]} />
          <Text style={[text.small, i + 1 === current && { color: colors.primary, fontWeight: '700' }]}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Carte de choix (médecin, soin) : grande zone tactile, informations clés, flèche. */
export function ChoiceCard({ title, subtitle, aside, onPress }: { title: string; subtitle?: string; aside?: string; onPress: () => void }) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const chevron = useForwardChevron();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle, aside].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surfaceMuted }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={text.label}>{title}</Text>
        {subtitle && <Text style={text.muted}>{subtitle}</Text>}
      </View>
      {aside && <Text style={[text.label, { color: colors.primary }]}>{aside}</Text>}
      <Ionicons name={chevron} size={20} color={colors.inkSubtle} />
    </Pressable>
  );
}

/** Bande de jours défilante : jour, date, places libres ; un jour complet est grisé. */
export function DateStrip({
  days,
  selected,
  onSelect,
}: {
  days: CalendarDay[];
  selected: string | null;
  onSelect: (date: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const t = useT();
  return (
    // flexGrow 0 : sinon la bande s'étire en hauteur quand il y a peu de créneaux en dessous.
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: space.sm, paddingVertical: space.xs, alignItems: 'flex-start' }}
    >
      {days.map((d) => {
        const isSelected = d.date === selected;
        const full = d.available === 0;
        return (
          <Pressable
            key={d.date}
            accessibilityRole="button"
            accessibilityLabel={t.booking.dayA11y(`${d.weekday} ${d.dayOfMonth} ${d.month}`, d.available)}
            accessibilityState={{ selected: isSelected, disabled: full }}
            disabled={full}
            onPress={() => onSelect(d.date)}
            style={[styles.day, isSelected && styles.daySelected, full && styles.dayFull]}
          >
            <Text style={[styles.dayWeek, isSelected && styles.onSelected]}>{d.weekday}</Text>
            <Text style={[styles.dayNum, isSelected && styles.onSelected]}>{d.dayOfMonth}</Text>
            <Text style={[styles.dayMonth, isSelected && styles.onSelected]}>{d.month}</Text>
            <Text style={[styles.dayCount, isSelected && styles.onSelected, full && { color: colors.inkSubtle }]}>
              {full ? t.booking.full : t.booking.free(d.available)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Filtre Toute la journée / Matin / Après-midi. */
export function PeriodFilter({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const t = useT();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t.booking.periodLabel} style={styles.segments}>
      {PERIODS.map((p) => {
        const selected = p === value;
        const label = t.booking.periods[p];
        return (
          <Pressable
            key={p}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(p)}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[text.small, { color: selected ? colors.primary : colors.inkMuted, fontWeight: '600' }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Grille d'heures : 3 par ligne, la sélection est bien visible. */
export function SlotGrid({
  slots,
  tz,
  selected,
  onSelect,
}: {
  slots: SlotDto[];
  tz: string;
  selected: string | null;
  onSelect: (slot: SlotDto) => void;
}) {
  const styles = useStyles();
  const t = useT();
  return (
    <View style={styles.grid}>
      {slots.map((s) => {
        const time = formatTime(s.startsAt, tz);
        const isSelected = s.id === selected;
        return (
          <Pressable
            key={s.id}
            accessibilityRole="button"
            accessibilityLabel={t.booking.slotA11y(time)}
            accessibilityState={{ selected: isSelected }}
            onPress={() => onSelect(s)}
            style={[styles.slot, isSelected && styles.slotSelected]}
          >
            <Text style={[styles.slotText, isSelected && styles.onSelected]}>{time}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  steps: { flexDirection: 'row', gap: space.xs },
  step: { flex: 1, gap: space.xs },
  stepBar: { height: 4, borderRadius: 2, backgroundColor: colors.border },
  stepBarDone: { backgroundColor: colors.primary },
  card: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  // Hauteur fixe : toutes les cartes de jours ont la même taille, quel que soit leur contenu.
  day: {
    width: 76,
    minHeight: 112,
    paddingVertical: space.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  daySelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayFull: { backgroundColor: colors.surfaceMuted, opacity: 0.6 },
  dayWeek: { fontSize: 13, color: colors.inkMuted, textTransform: 'capitalize' },
  dayNum: { fontSize: 24, fontWeight: '700', color: colors.ink },
  dayMonth: { fontSize: 13, color: colors.inkMuted },
  dayCount: { fontSize: 12, fontWeight: '600', color: colors.success, marginTop: 2 },
  onSelected: { color: colors.onPrimary },
  segments: { flexDirection: 'row', backgroundColor: colors.surfaceMuted, borderRadius: radius.md, padding: 3 },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  segmentSelected: { backgroundColor: colors.surface },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  slot: {
    width: '31.5%',
    minHeight: TOUCH_MIN,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  slotSelected: { backgroundColor: colors.primary },
  slotText: { fontSize: 17, fontWeight: '600', color: colors.primary },
}));
