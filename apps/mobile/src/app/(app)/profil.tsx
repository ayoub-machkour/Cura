import { ageFrom, formatBirthDate, formatPhone, type PatientDto, SEX_LABELS, UpdateMyProfileRequest } from '@cura/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { AppearanceSettings } from '@/features/appearance/AppearanceSettings';
import { useMyRecord, useUpdateMyRecord } from '@/features/appointments/api';
import { PushSettings } from '@/features/push/PushSettings';
import { useSession, useUser } from '@/lib/session';
import { AppText, Banner, Button, Card, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { Form, PhoneField, SubmitButton, TextField, useZodForm } from '@/ui/form';
import { useTheme } from '@/ui/theme';

function Row({ label, value }: { label: string; value: string | null }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 2 }}>
      <AppText variant="small">{label}</AppText>
      <AppText style={value ? undefined : { color: colors.inkSubtle }}>{value ?? 'Non renseigné'}</AppText>
    </View>
  );
}

/** Mon profil : identité (tenue par le cabinet) et coordonnées (modifiables par le patient). */
export default function Profile() {
  const user = useUser();
  const { signOut } = useSession();
  const record = useMyRecord();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);

  if (record.isPending) return <Loading />;
  const p = record.data;

  return (
    <Screen>
      <AppText variant="title">Profil</AppText>
      {record.isError && <Banner tone="danger" message={errorText(record.error)} />}
      {saved && <Banner tone="success" message="Vos coordonnées sont à jour." />}

      {p && (
        <Card>
          <AppText variant="heading">{`${p.firstName} ${p.lastName}`}</AppText>
          <Row label="Date de naissance" value={`${formatBirthDate(p.birthDate)} (${ageFrom(p.birthDate)} ans)`} />
          <Row label="Sexe" value={p.sex ? SEX_LABELS[p.sex] : null} />
          <Row label="N° CIN" value={p.nationalId} />
          <AppText variant="small">
            Une erreur sur votre nom, date de naissance ou CIN ? Le secrétariat la corrige sur présentation d’une pièce d’identité.
          </AppText>
        </Card>
      )}

      {p && !editing && (
        <Card>
          <AppText variant="label">Coordonnées</AppText>
          <Row label="Téléphone" value={formatPhone(p.phone)} />
          <Row label="Email de contact" value={p.email} />
          <Row label="Compte" value={user.email} />
          <Button
            title="Modifier mes coordonnées"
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

      <PushSettings />
      <AppearanceSettings />

      <Button
        title="Se déconnecter"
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

/** Téléphone et email : validés par le schéma partagé ; vider l'email l'efface. */
function EditContact({ patient, onDone }: { patient: PatientDto; onDone: (saved: boolean) => void }) {
  const update = useUpdateMyRecord();
  const form = useZodForm(UpdateMyProfileRequest, { defaultValues: { phone: patient.phone, email: patient.email ?? '' } });
  return (
    <Card>
      <Form form={form}>
        <PhoneField name="phone" label="Téléphone" />
        <TextField
          name="email"
          label="Email de contact"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          hint="Pour les rappels de rendez-vous"
        />
        <SubmitButton
          form={form}
          title="Enregistrer"
          onSubmit={async (v) => {
            await update.mutateAsync({ phone: v.phone, email: v.email ?? null });
            onDone(true);
          }}
        />
        <Button title="Annuler" variant="ghost" onPress={() => onDone(false)} />
      </Form>
    </Card>
  );
}
