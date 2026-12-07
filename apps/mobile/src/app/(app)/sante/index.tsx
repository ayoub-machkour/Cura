import Ionicons from '@expo/vector-icons/Ionicons';
import {
  bodyMassIndex,
  formatBirthDate,
  formatHealthDate,
  type HealthEntryDto,
  type HealthEntryKind,
  type HealthProfileDto,
  labelsFor,
} from '@cura/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useMyRecord } from '@/features/appointments/api';
import { type Person, peopleOf } from '@/features/appointments/people';
import { useFamily } from '@/features/booking/api';
import { VisitsSection } from '@/features/consultations/VisitsSection';
import { DocumentsSection } from '@/features/documents/DocumentsSection';
import { useHealthProfile, useRemoveMeasurement } from '@/features/health/api';
import { WrittenDocumentsCard } from '@/features/medical-documents/WrittenDocuments';
import { useLocale, useT } from '@/i18n';
import { useUser } from '@/lib/session';
import { AppText, Badge, Banner, Card, Loading, Screen, type Tone, useForwardChevron } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips, Segmented } from '@/ui/segmented';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';

/** Ordre du carnet de santé : ce que le médecin demande en premier. */
const SECTIONS: readonly HealthEntryKind[] = ['condition', 'medication', 'allergy', 'family_history', 'surgery', 'vaccine'];
const STATUS_TONE: Record<string, Tone> = { active: 'warning', remission: 'info', resolved: 'neutral' };
const number = (n: number) => String(n).replace('.', ',');
type HealthView = 'profile' | 'visits' | 'documents';

const viewOf = (vue: string | undefined): HealthView =>
  vue === 'documents' ? 'documents' : vue === 'consultations' ? 'visits' : 'profile';

/**
 * Santé : le profil santé de chaque personne gérée par le compte (soi-même, puis ses proches).
 * Visible par le patient et son médecin uniquement, jamais par le secrétariat.
 */
export default function Health() {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const user = useUser();
  const me = useMyRecord();
  const family = useFamily();
  const self = user.patientId ? { id: user.patientId, firstName: me.data?.firstName ?? t.common.me } : null;
  const people = peopleOf(self, family.data ?? [], { me: t.common.me, aRelative: t.common.aRelative, relation: t.relation });
  const views = [
    { value: 'profile', label: t.health.profile },
    { value: 'visits', label: t.health.visits },
    { value: 'documents', label: t.health.documents },
  ] as const;
  // Ouvert depuis une notification : ?vue=documents|consultations&personne=<dossier>.
  const params = useLocalSearchParams<{ vue?: string; personne?: string }>();
  const [who, setWho] = useState<string | undefined>(params.personne);
  const [view, setView] = useState<HealthView>(viewOf(params.vue));
  // Nouvelle ouverture depuis une notification (écran déjà affiché) : on suit le lien.
  const link = `${params.vue ?? ''}|${params.personne ?? ''}`;
  const [followed, setFollowed] = useState(link);
  if (link !== followed) {
    setFollowed(link);
    if (params.vue) setView(viewOf(params.vue));
    if (params.personne) setWho(params.personne);
  }
  const person = people.find((p) => p.id === who) ?? people[0];
  // Profil chargé seulement quand il est affiché.
  const health = useHealthProfile(view === 'profile' ? person?.id : undefined);
  const whose = person?.relation ? person.firstName : null;

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <AppText variant="title">{t.health.title}</AppText>
        <AppText variant="muted">
          {view === 'documents'
            ? t.health.docsSubtitle(whose)
            : view === 'visits'
              ? t.health.visitsSubtitle(whose)
              : t.health.profileSubtitle(whose)}
        </AppText>
      </View>
      <Segmented options={views} value={view} onChange={setView} />
      {people.length > 1 && person && (
        <Chips
          label={t.health.profileOf}
          options={people.map((p) => ({ value: p.id, label: p.name }))}
          value={person.id}
          onChange={setWho}
        />
      )}
      <View style={s.privacy}>
        <Ionicons name="lock-closed-outline" size={16} color={colors.inkMuted} />
        <AppText variant="small" style={{ flex: 1 }}>
          {t.health.privacy}
        </AppText>
      </View>

      {!person ? (
        <Banner tone="info" message={t.health.notLinked} />
      ) : view === 'documents' ? (
        <>
          <WrittenDocumentsCard person={person} />
          <DocumentsSection person={person} />
        </>
      ) : view === 'visits' ? (
        <VisitsSection person={person} />
      ) : health.isPending ? (
        <Loading />
      ) : health.isError ? (
        <Banner tone="danger" message={errorText(health.error)} />
      ) : (
        <HealthSections profile={health.data} person={person} />
      )}
    </Screen>
  );
}

function HealthSections({ profile, person }: { profile: HealthProfileDto; person: Person }) {
  const go = (pathname: '/sante/element' | '/sante/habitudes' | '/sante/mesure', params: Record<string, string> = {}) =>
    router.push({ pathname, params: { patientId: person.id, who: person.name, self: person.relation === null ? '1' : '', ...params } });
  return (
    <>
      {SECTIONS.slice(0, 3).map((kind) => (
        <EntrySection key={kind} kind={kind} entries={profile.entries.filter((e) => e.kind === kind)} onOpen={go} />
      ))}
      <LifestyleSection profile={profile} onEdit={() => go('/sante/habitudes')} />
      {SECTIONS.slice(3).map((kind) => (
        <EntrySection key={kind} kind={kind} entries={profile.entries.filter((e) => e.kind === kind)} onOpen={go} />
      ))}
      <MeasurementsSection profile={profile} patientId={person.id} onAdd={() => go('/sante/mesure')} />
    </>
  );
}

function SectionCard({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action: { label: string; onPress: () => void };
}) {
  const { colors, text } = useTheme();
  const s = useS();
  return (
    <Card accessibilityLabel={title} style={{ gap: space.md }}>
      <AppText variant="heading">{title}</AppText>
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        onPress={action.onPress}
        style={({ pressed }) => [s.add, pressed && { backgroundColor: colors.primarySoft }]}
      >
        <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
        <Text style={[text.label, { color: colors.primary }]}>{action.label}</Text>
      </Pressable>
    </Card>
  );
}

function EntrySection({
  kind,
  entries,
  onOpen,
}: {
  kind: HealthEntryKind;
  entries: HealthEntryDto[];
  onOpen: (pathname: '/sante/element', params: Record<string, string>) => void;
}) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const chevron = useForwardChevron();
  const { title, question, add } = labelsFor(useLocale()).healthEntry[kind];
  return (
    <SectionCard title={title} action={{ label: add, onPress: () => onOpen('/sante/element', { kind }) }}>
      {entries.length === 0 ? (
        <AppText variant="muted">{question}</AppText>
      ) : (
        <View>
          {entries.map((e, i) => (
            <Pressable
              key={e.id}
              accessibilityRole="button"
              accessibilityLabel={t.health.edit(e.label)}
              onPress={() => onOpen('/sante/element', { kind, entryId: e.id })}
              style={({ pressed }) => [s.row, i > 0 && s.rowBorder, pressed && { opacity: 0.7 }]}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <AppText variant="label" style={kind === 'allergy' ? { color: colors.danger } : undefined}>
                  {e.label}
                </AppText>
                <EntryMeta entry={e} />
              </View>
              <Ionicons name={chevron} size={18} color={colors.inkSubtle} />
            </Pressable>
          ))}
        </View>
      )}
    </SectionCard>
  );
}

function EntryMeta({ entry: e }: { entry: HealthEntryDto }) {
  const labels = labelsFor(useLocale());
  const when = formatHealthDate(e.year, e.month);
  const line = [when, e.detail].filter(Boolean).join(' · ');
  return (
    <>
      {(e.status || e.relative) && (
        <View style={{ flexDirection: 'row', gap: space.xs }}>
          {e.status && <Badge label={labels.conditionStatus[e.status]} tone={STATUS_TONE[e.status]} />}
          {e.relative && <Badge label={labels.familyRelative[e.relative]} />}
        </View>
      )}
      {line !== '' && <AppText variant="small">{line}</AppText>}
    </>
  );
}

function LifestyleSection({ profile: { lifestyle: l }, onEdit }: { profile: HealthProfileDto; onEdit: () => void }) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const labels = labelsFor(useLocale());
  const rows = [
    { label: t.health.tobacco, value: l.tobacco && labels.tobacco[l.tobacco] },
    { label: t.health.alcohol, value: l.alcohol && labels.alcohol[l.alcohol] },
    { label: t.health.activity, value: l.activity && labels.activity[l.activity] },
  ];
  return (
    <SectionCard
      title={t.health.lifestyle}
      action={{ label: l.updatedAt ? t.health.editLifestyle : t.health.fillLifestyle, onPress: onEdit }}
    >
      {rows.map((r) => (
        <View key={r.label} style={s.pair}>
          <AppText variant="muted">{r.label}</AppText>
          <AppText style={r.value ? undefined : { color: colors.inkSubtle }}>{r.value ?? t.common.notProvided}</AppText>
        </View>
      ))}
    </SectionCard>
  );
}

function MeasurementsSection({
  profile: { measurements },
  patientId,
  onAdd,
}: {
  profile: HealthProfileDto;
  patientId: string;
  onAdd: () => void;
}) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  const remove = useRemoveMeasurement(patientId);
  const height = measurements.find((m) => m.heightCm !== null)?.heightCm ?? null;
  const weight = measurements.find((m) => m.weightKg !== null)?.weightKg ?? null;
  const bmi = bodyMassIndex(height, weight);
  const confirmRemove = (id: string, date: string) =>
    Alert.alert(t.health.removeMeasurement, t.health.measurementOf(date), [
      { text: t.common.keep, style: 'cancel' },
      { text: t.common.remove, style: 'destructive', onPress: () => remove.mutate(id) },
    ]);
  return (
    <SectionCard title={t.health.measurements} action={{ label: t.health.addMeasurement, onPress: onAdd }}>
      <View style={s.tiles}>
        <Tile label={t.health.height} value={height === null ? null : t.health.cm(number(height))} />
        <Tile label={t.health.weight} value={weight === null ? null : t.health.kg(number(weight))} />
        <Tile label={t.health.bmi} value={bmi === null ? null : number(bmi)} />
      </View>
      {measurements.slice(0, 5).map((m) => {
        const date = formatBirthDate(m.measuredOn);
        const values = [m.heightCm !== null && t.health.cm(number(m.heightCm)), m.weightKg !== null && t.health.kg(number(m.weightKg))]
          .filter(Boolean)
          .join(' · ');
        return (
          <View key={m.id} style={[s.row, s.rowBorder]}>
            <View style={{ flex: 1 }}>
              <AppText>{values}</AppText>
              <AppText variant="small">{date}</AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.health.removeMeasurementA11y(date)}
              hitSlop={8}
              onPress={() => confirmRemove(m.id, date)}
              style={s.icon}
            >
              <Ionicons name="trash-outline" size={20} color={colors.inkMuted} />
            </Pressable>
          </View>
        );
      })}
    </SectionCard>
  );
}

function Tile({ label, value }: { label: string; value: string | null }) {
  const { colors } = useTheme();
  const s = useS();
  const t = useT();
  return (
    <View style={s.tile} accessible accessibilityLabel={t.common.labelValue(label, value ?? t.common.notProvided)}>
      <AppText variant="small">{label}</AppText>
      <AppText variant="heading" style={value ? undefined : { color: colors.inkSubtle }}>
        {value ?? '-'}
      </AppText>
    </View>
  );
}

const useS = makeStyles((colors) => ({
  privacy: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH_MIN, paddingVertical: space.sm },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
  },
  pair: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  tiles: { flexDirection: 'row', gap: space.sm },
  tile: { flex: 1, backgroundColor: colors.surfaceMuted, borderRadius: radius.md, padding: space.md, gap: 2 },
  icon: { minWidth: TOUCH_MIN, minHeight: TOUCH_MIN, alignItems: 'center', justifyContent: 'center' },
}));
