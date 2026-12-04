import Ionicons from '@expo/vector-icons/Ionicons';
import { formatTime, type SlotDto } from '@cura/shared';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';
import { type CalendarDay, type Period, PERIODS } from './calendar';

/** Progression du parcours (comme sur un site de réservation de vols). */
export function Steps({ current }: { current: 1 | 2 | 3 | 4 }) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const labels = ['Médecin', 'Soin', 'Date', 'Confirmation'];
  return (
    <View accessibilityLabel={`Étape ${current} sur 4 : ${labels[current - 1]}`} style={styles.steps}>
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
      <Ionicons name="chevron-forward" size={20} color={colors.inkSubtle} />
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
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: space.xs }}>
      {days.map((d) => {
        const isSelected = d.date === selected;
        const full = d.available === 0;
        return (
          <Pressable
            key={d.date}
            accessibilityRole="button"
            accessibilityLabel={`${d.weekday} ${d.dayOfMonth} ${d.month}, ${full ? 'complet' : `${d.available} créneau${d.available > 1 ? 'x' : ''} libre${d.available > 1 ? 's' : ''}`}`}
            accessibilityState={{ selected: isSelected, disabled: full }}
            disabled={full}
            onPress={() => onSelect(d.date)}
            style={[styles.day, isSelected && styles.daySelected, full && styles.dayFull]}
          >
            <Text style={[styles.dayWeek, isSelected && styles.onSelected]}>{d.weekday}</Text>
            <Text style={[styles.dayNum, isSelected && styles.onSelected]}>{d.dayOfMonth}</Text>
            <Text style={[styles.dayMonth, isSelected && styles.onSelected]}>{d.month}</Text>
            <Text style={[styles.dayCount, isSelected && styles.onSelected, full && { color: colors.inkSubtle }]}>
              {full ? 'Complet' : `${d.available} libre${d.available > 1 ? 's' : ''}`}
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
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Moment de la journée" style={styles.segments}>
      {PERIODS.map((p) => {
        const selected = p.value === value;
        return (
          <Pressable
            key={p.value}
            accessibilityRole="radio"
            accessibilityLabel={p.label}
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(p.value)}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[text.small, { color: selected ? colors.primary : colors.inkMuted, fontWeight: '600' }]}>{p.label}</Text>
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
  return (
    <View style={styles.grid}>
      {slots.map((s) => {
        const time = formatTime(s.startsAt, tz);
        const isSelected = s.id === selected;
        return (
          <Pressable
            key={s.id}
            accessibilityRole="button"
            accessibilityLabel={`Créneau de ${time}`}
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
  day: {
    width: 76,
    paddingVertical: space.md,
    alignItems: 'center',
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
