import {
  ageFrom,
  formatBirthDate,
  formatDayLong,
  formatPhone,
  labelsFor,
  PATIENT_COVERAGES,
  type PatientDto,
  UpdateMyProfileRequest,
} from '@cura/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { AppearanceSettings } from '@/features/appearance/AppearanceSettings';
import { useMyRecord, useUpdateMyRecord } from '@/features/appointments/api';
import { useFamily } from '@/features/booking/api';
import { useDeletionStatus } from '@/features/privacy/api';
import { LanguageSettings } from '@/features/language/LanguageSettings';
import { PushSettings } from '@/features/push/PushSettings';
import { useLocale, useT } from '@/i18n';
import { useSession, useUser } from '@/lib/session';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { ChoiceField, Form, PhoneField, SubmitButton, TextField, useZodForm } from '@/ui/form';
import { useTheme } from '@/ui/theme';

/** Numéro lu de gauche à droite même en arabe (isolement Unicode U+2066 … U+2069). */
const ltr = (s: string) => `\u2066${s}\u2069`;

function Row({ label, value }: { label: string; value: string | null }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View style={{ gap: 2 }}>
      <AppText variant="small">{label}</AppText>
      <AppText style={value ? undefined : { color: colors.inkSubtle }}>{value ?? t.common.notProvided}</AppText>
    </View>
  );
}

/** Mon profil : identité (tenue par le cabinet) et coordonnées (modifiables par le patient). */
export default function Profile() {
  const user = useUser();
  const { signOut } = useSession();
  const t = useT();
  const locale = useLocale();
  const record = useMyRecord();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);

  if (record.isPending) return <Loading />;
  const p = record.data;

  return (
    <Screen>
      <AppText variant="title">{t.profile.title}</AppText>
      {record.isError && <Banner tone="danger" message={errorText(record.error)} />}
      {saved && <Banner tone="success" message={t.profile.saved} />}

      {p && (
        <Card>
          <AppText variant="heading">{`${p.firstName} ${p.lastName}`}</AppText>
          <Row label={t.auth.birthDate} value={t.profile.birth(formatBirthDate(p.birthDate), ageFrom(p.birthDate))} />
          <Row label={t.auth.sex} value={p.sex ? labelsFor(locale).sex[p.sex] : null} />
          <Row label={t.auth.nationalId} value={p.nationalId} />
          <AppText variant="small">{t.profile.identityHint}</AppText>
        </Card>
      )}

      {p && !editing && (
        <Card>
          <AppText variant="label">{t.profile.contact}</AppText>
          <Row label={t.auth.phone} value={ltr(formatPhone(p.phone))} />
          <Row label={t.profile.contactEmail} value={p.email} />
          <Row label={t.profile.coverage} value={p.coverage ? labelsFor(locale).coverage[p.coverage] : null} />
          <Row label={t.profile.account} value={user.email} />
          <Button
            title={t.profile.editContact}
            variant="secondary"
            onPress={() => {
              setSaved(false);
              setEditing(true);
            }}
          />
        </Card>
      )}
      {p && editing && (
        <EditContact
          patient={p}
          onDone={(ok) => {
            setEditing(false);
            setSaved(ok);
          }}
        />
      )}

      <FamilySummary />
      <PushSettings />
      <LanguageSettings />
      <AppearanceSettings />
      <MyDataSummary />

      <Button
        title={t.profile.signOut}
        variant="ghost"
        loading={leaving}
        onPress={() => {
          setLeaving(true);
          void signOut().finally(() => setLeaving(false));
        }}
      />
    </Screen>
  );
}

/** Ma famille : qui ce compte gère, et l'accès à l'écran pour ajouter ou retirer un proche. */
function FamilySummary() {
  const t = useT();
  const members = useFamily().data ?? [];
  return (
    <Card>
      <AppText variant="label">{t.family.title}</AppText>
      <AppText variant="muted">
        {members.length === 0 ? t.family.summaryNone : t.family.summary(members.map((m) => m.patient.firstName).join(', '))}
      </AppText>
      <Button title={t.family.manage} variant="secondary" onPress={() => router.push('/profil/famille')} />
    </Card>
  );
}

/** Mes données : accès à l'export et à la suppression ; une suppression prévue est rappelée ici. */
function MyDataSummary() {
  const t = useT();
  const pending = useDeletionStatus().data?.pending;
  return (
    <Card>
      <AppText variant="label">{t.privacy.title}</AppText>
      {pending ? (
        <Banner
          tone="warning"
          title={t.privacy.pendingTitle}
          message={t.privacy.pending(formatDayLong(pending.dueAt, 'Africa/Casablanca'))}
        />
      ) : (
        <AppText variant="muted">{t.privacy.summary}</AppText>
      )}
      <Button title={t.privacy.open} variant="secondary" onPress={() => router.push('/profil/mes-donnees')} />
    </Card>
  );
}

/** Téléphone et email : validés par le schéma partagé ; vider l'email l'efface. */
function EditContact({ patient, onDone }: { patient: PatientDto; onDone: (saved: boolean) => void }) {
  const update = useUpdateMyRecord();
  const t = useT();
  const locale = useLocale();
  const form = useZodForm(UpdateMyProfileRequest, {
    defaultValues: { phone: patient.phone, email: patient.email ?? '', coverage: patient.coverage ?? undefined },
  });
  return (
    <Card>
      <Form form={form}>
        <PhoneField name="phone" label={t.auth.phone} />
        <TextField
          name="email"
          label={t.profile.contactEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          hint={t.profile.contactEmailHint}
        />
        <ChoiceField
          name="coverage"
          label={t.profile.coverage}
          options={PATIENT_COVERAGES.map((c) => ({ value: c, label: labelsFor(locale).coverage[c] }))}
        />
        <AppText variant="small">{t.profile.coverageHint}</AppText>
        <SubmitButton
          form={form}
          title={t.common.save}
          onSubmit={async (v) => {
            await update.mutateAsync({ phone: v.phone, email: v.email ?? null, coverage: v.coverage ?? null });
            onDone(true);
          }}
        />
        <Button title={t.common.cancel} variant="ghost" onPress={() => onDone(false)} />
      </Form>
    </Card>
  );
}
