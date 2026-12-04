import Ionicons from '@expo/vector-icons/Ionicons';
import {
  ACTIVITY_LABELS,
  ALCOHOL_LABELS,
  bodyMassIndex,
  CONDITION_STATUS_LABELS,
  FAMILY_RELATIVE_LABELS,
  formatBirthDate,
  formatHealthDate,
  HEALTH_ENTRY_LABELS,
  type HealthEntryDto,
  type HealthEntryKind,
  type HealthProfileDto,
  TOBACCO_LABELS,
} from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useMyRecord } from '@/features/appointments/api';
import { type Person, peopleOf } from '@/features/appointments/people';
import { useFamily } from '@/features/booking/api';
import { DocumentsSection } from '@/features/documents/DocumentsSection';
import { useHealthProfile, useRemoveMeasurement } from '@/features/health/api';
import { useUser } from '@/lib/session';
import { AppText, Badge, Banner, Card, Loading, Screen, type Tone } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Chips, Segmented } from '@/ui/segmented';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from '@/ui/theme';

/** Ordre du carnet de santé : ce que le médecin demande en premier. */
const SECTIONS: readonly HealthEntryKind[] = ['condition', 'medication', 'allergy', 'family_history', 'surgery', 'vaccine'];
const STATUS_TONE: Record<string, Tone> = { active: 'warning', remission: 'info', resolved: 'neutral' };
const number = (n: number) => String(n).replace('.', ',');
type HealthView = 'profile' | 'documents';
const VIEWS = [
  { value: 'profile', label: 'Profil santé' },
  { value: 'documents', label: 'Documents' },
] as const;

/**
 * Santé : le profil santé de chaque personne gérée par le compte (soi-même, puis ses proches).
 * Visible par le patient et son médecin uniquement, jamais par le secrétariat.
 */
export default function Health() {
  const { colors } = useTheme();
  const s = useS();
  const user = useUser();
  const me = useMyRecord();
  const family = useFamily();
  const self = user.patientId ? { id: user.patientId, firstName: me.data?.firstName ?? 'Moi' } : null;
  const people = peopleOf(self, family.data ?? []);
  const [who, setWho] = useState<string | undefined>(undefined);
  const [view, setView] = useState<HealthView>('profile');
  const person = people.find((p) => p.id === who) ?? people[0];
  // Profil chargé seulement quand il est affiché.
  const health = useHealthProfile(view === 'profile' ? person?.id : undefined);
  const whose = person?.relation ? `de ${person.firstName}` : '';

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <AppText variant="title">Santé</AppText>
        <AppText variant="muted">
          {view === 'documents'
            ? `${whose ? `Les documents ${whose}` : 'Vos documents'} : ordonnances, analyses, imagerie…`
            : `${whose ? `Le profil santé ${whose}.` : 'Votre profil santé.'} Il aide votre médecin à mieux vous soigner.`}
        </AppText>
      </View>
      <Segmented options={VIEWS} value={view} onChange={setView} />
      {people.length > 1 && person && (
        <Chips label="Profil de" options={people.map((p) => ({ value: p.id, label: p.name }))} value={person.id} onChange={setWho} />
      )}
      <View style={s.privacy}>
        <Ionicons name="lock-closed-outline" size={16} color={colors.inkMuted} />
        <AppText variant="small" style={{ flex: 1 }}>
          Visible uniquement par vous et votre médecin. Le secrétariat n’y a pas accès.
        </AppText>
      </View>

      {!person ? (
        <Banner tone="info" message="Votre dossier n’est pas encore relié au cabinet." />
      ) : view === 'documents' ? (
        <DocumentsSection person={person} />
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
    router.push({ pathname, params: { patientId: person.id, who: person.name, ...params } });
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
  const { title, question, add } = HEALTH_ENTRY_LABELS[kind];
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
              accessibilityLabel={`Modifier ${e.label}`}
              onPress={() => onOpen('/sante/element', { kind, entryId: e.id })}
              style={({ pressed }) => [s.row, i > 0 && s.rowBorder, pressed && { opacity: 0.7 }]}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <AppText variant="label" style={kind === 'allergy' ? { color: colors.danger } : undefined}>
                  {e.label}
                </AppText>
                <EntryMeta entry={e} />
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.inkSubtle} />
            </Pressable>
          ))}
        </View>
      )}
    </SectionCard>
  );
}

function EntryMeta({ entry: e }: { entry: HealthEntryDto }) {
  const when = formatHealthDate(e.year, e.month);
  const line = [when, e.detail].filter(Boolean).join(' · ');
  return (
    <>
      {(e.status || e.relative) && (
        <View style={{ flexDirection: 'row', gap: space.xs }}>
          {e.status && <Badge label={CONDITION_STATUS_LABELS[e.status]} tone={STATUS_TONE[e.status]} />}
          {e.relative && <Badge label={FAMILY_RELATIVE_LABELS[e.relative]} />}
        </View>
      )}
      {line !== '' && <AppText variant="small">{line}</AppText>}
    </>
  );
}

function LifestyleSection({ profile: { lifestyle: l }, onEdit }: { profile: HealthProfileDto; onEdit: () => void }) {
  const { colors } = useTheme();
  const s = useS();
  const rows = [
    { label: 'Tabac', value: l.tobacco && TOBACCO_LABELS[l.tobacco] },
    { label: 'Alcool', value: l.alcohol && ALCOHOL_LABELS[l.alcohol] },
    { label: 'Activité physique', value: l.activity && ACTIVITY_LABELS[l.activity] },
  ];
  return (
    <SectionCard
      title="Habitudes de vie"
      action={{ label: l.updatedAt ? 'Modifier mes habitudes' : 'Renseigner mes habitudes', onPress: onEdit }}
    >
      {rows.map((r) => (
        <View key={r.label} style={s.pair}>
          <AppText variant="muted">{r.label}</AppText>
          <AppText style={r.value ? undefined : { color: colors.inkSubtle }}>{r.value ?? 'Non renseigné'}</AppText>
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
  const remove = useRemoveMeasurement(patientId);
  const height = measurements.find((m) => m.heightCm !== null)?.heightCm ?? null;
  const weight = measurements.find((m) => m.weightKg !== null)?.weightKg ?? null;
  const bmi = bodyMassIndex(height, weight);
  const confirmRemove = (id: string, date: string) =>
    Alert.alert('Supprimer cette mesure ?', `Mesure du ${date}`, [
      { text: 'Garder', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: () => remove.mutate(id) },
    ]);
  return (
    <SectionCard title="Mesures" action={{ label: 'Ajouter une mesure', onPress: onAdd }}>
      <View style={s.tiles}>
        <Tile label="Taille" value={height === null ? null : `${number(height)} cm`} />
        <Tile label="Poids" value={weight === null ? null : `${number(weight)} kg`} />
        <Tile label="IMC" value={bmi === null ? null : number(bmi)} />
      </View>
      {measurements.slice(0, 5).map((m) => {
        const date = formatBirthDate(m.measuredOn);
        const values = [m.heightCm !== null && `${number(m.heightCm)} cm`, m.weightKg !== null && `${number(m.weightKg)} kg`]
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
              accessibilityLabel={`Supprimer la mesure du ${date}`}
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
  return (
    <View style={s.tile} accessible accessibilityLabel={`${label} : ${value ?? 'non renseigné'}`}>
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
