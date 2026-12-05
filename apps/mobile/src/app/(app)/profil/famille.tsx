import {
  AddDependentRequest,
  ageFrom,
  FAMILY_RELATIONSHIPS,
  type FamilyMemberDto,
  formatBirthDate,
  LinkDependentRequest,
  sexOptionsFor,
} from '@cura/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { useFamily } from '@/features/booking/api';
import { useAddDependent, useLinkDependent, useRemoveDependent } from '@/features/family/api';
import { useLocale, useT } from '@/i18n';
import { AppText, Banner, Button, Card, EmptyState, Loading, Screen } from '@/ui/components';
import { errorText } from '@/ui/errors';
import { ChoiceField, DateField, Form, InvitationCodeField, SubmitButton, TextField, useZodForm } from '@/ui/form';

type Mode = 'list' | 'new' | 'code';

/**
 * Ma famille : les proches dont ce compte gère les rendez-vous. Deux façons d'en ajouter :
 * un proche jamais venu au cabinet (nouveau dossier), ou un proche déjà suivi, avec le code
 * remis à l'accueil et sa date de naissance (personne ne peut s'approprier un dossier existant).
 */
export default function Family() {
  const t = useT();
  const family = useFamily();
  const [mode, setMode] = useState<Mode>('list');
  const [done, setDone] = useState<string | null>(null);

  const added = (m: FamilyMemberDto) => {
    setDone(t.family.added(m.patient.firstName));
    setMode('list');
  };

  if (family.isPending) return <Loading />;

  return (
    <Screen>
      <AppText variant="muted">{t.family.intro}</AppText>
      {family.isError && <Banner tone="danger" message={errorText(family.error)} />}
      {done && <Banner tone="success" message={done} />}

      {mode === 'new' && <NewRelative onDone={added} onCancel={() => setMode('list')} />}
      {mode === 'code' && <LinkRelative onDone={added} onCancel={() => setMode('list')} />}

      {mode === 'list' && (
        <>
          {(family.data ?? []).length === 0 ? (
            <EmptyState title={t.family.empty} message={t.family.emptyHint} />
          ) : (
            (family.data ?? []).map((m) => <Member key={m.patient.id} member={m} onRemoved={setDone} />)
          )}
          <Card>
            <AppText variant="label">{t.family.addTitle}</AppText>
            <Button
              title={t.family.addNew}
              onPress={() => {
                setDone(null);
                setMode('new');
              }}
            />
            <AppText variant="small">{t.family.addNewHint}</AppText>
            <Button
              title={t.family.addWithCode}
              variant="secondary"
              onPress={() => {
                setDone(null);
                setMode('code');
              }}
            />
            <AppText variant="small">{t.family.addWithCodeHint}</AppText>
          </Card>
        </>
      )}
    </Screen>
  );
}

function useRelationOptions() {
  const t = useT();
  return FAMILY_RELATIONSHIPS.map((r) => ({ value: r, label: t.family.relationChoice[r] }));
}

/** Un proche : identité, lien, et retrait (avec confirmation : ses rendez-vous ne s'affichent plus ici). */
function Member({ member, onRemoved }: { member: FamilyMemberDto; onRemoved: (message: string) => void }) {
  const t = useT();
  const remove = useRemoveDependent();
  const [confirming, setConfirming] = useState(false);
  const { patient } = member;
  const name = `${patient.firstName} ${patient.lastName}`;
  return (
    <Card accessibilityLabel={name}>
      <AppText variant="heading">{name}</AppText>
      <AppText variant="muted">{`${t.family.relationChoice[member.relationship]} · ${t.profile.birth(formatBirthDate(patient.birthDate), ageFrom(patient.birthDate))}`}</AppText>
      {remove.isError && <Banner tone="danger" message={errorText(remove.error)} />}
      {confirming ? (
        <View style={{ gap: 8 }}>
          <AppText>{t.family.removeConfirm(patient.firstName)}</AppText>
          <Button
            title={t.family.removeYes}
            variant="danger"
            loading={remove.isPending}
            onPress={() => remove.mutate(patient.id, { onSuccess: () => onRemoved(t.family.removed(patient.firstName)) })}
          />
          <Button title={t.common.cancel} variant="ghost" onPress={() => setConfirming(false)} />
        </View>
      ) : (
        <Button title={t.family.remove} variant="ghost" onPress={() => setConfirming(true)} />
      )}
    </Card>
  );
}

function NewRelative({ onDone, onCancel }: { onDone: (m: FamilyMemberDto) => void; onCancel: () => void }) {
  const t = useT();
  const locale = useLocale();
  const add = useAddDependent();
  const form = useZodForm(AddDependentRequest, { defaultValues: { firstName: '', lastName: '', birthDate: '' } });
  return (
    <Card>
      <AppText variant="label">{t.family.addNew}</AppText>
      <Form form={form}>
        <TextField name="firstName" label={t.auth.firstName} autoComplete="off" />
        <TextField name="lastName" label={t.auth.lastName} autoComplete="off" />
        <DateField name="birthDate" label={t.auth.birthDate} />
        <ChoiceField name="sex" label={`${t.auth.sex} (${t.common.optional})`} options={sexOptionsFor(locale)} />
        <ChoiceField name="relationship" label={t.family.relationship} options={useRelationOptions()} />
        <SubmitButton form={form} title={t.family.addSubmit} onSubmit={async (v) => onDone(await add.mutateAsync(v))} />
        <Button title={t.common.cancel} variant="ghost" onPress={onCancel} />
      </Form>
    </Card>
  );
}

function LinkRelative({ onDone, onCancel }: { onDone: (m: FamilyMemberDto) => void; onCancel: () => void }) {
  const t = useT();
  const link = useLinkDependent();
  const form = useZodForm(LinkDependentRequest, { defaultValues: { code: '', birthDate: '' } });
  return (
    <Card>
      <AppText variant="label">{t.family.addWithCode}</AppText>
      <AppText variant="small">{t.family.codeExplain}</AppText>
      <Form form={form}>
        <InvitationCodeField name="code" label={t.auth.activationCode} />
        <DateField name="birthDate" label={t.family.relativeBirthDate} />
        <ChoiceField name="relationship" label={t.family.relationship} options={useRelationOptions()} />
        <SubmitButton form={form} title={t.family.linkSubmit} onSubmit={async (v) => onDone(await link.mutateAsync(v))} />
        <Button title={t.common.cancel} variant="ghost" onPress={onCancel} />
      </Form>
    </Card>
  );
}
