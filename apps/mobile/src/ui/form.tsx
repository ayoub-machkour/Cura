/**
 * Formulaires de l'application patient : TOUTE validation passe par les schémas Zod de @cura/shared
 * (les mêmes que l'API, la base de données et l'application cabinet). Aucune règle n'est réécrite ici.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import Ionicons from '@expo/vector-icons/Ionicons';
import { formatBirthDate, frDateToIso, maskDateInput, maskInvitationCode, maxLengthOf, normalizePhone, stripEmpty } from '@cura/shared';
import { type ReactNode, useState } from 'react';
import {
  Controller,
  type FieldValues,
  FormProvider,
  type Path,
  type Resolver,
  useForm,
  type UseFormProps,
  type UseFormReturn,
  useFormContext,
} from 'react-hook-form';
import { Pressable, Text, TextInput, type TextInputProps, View } from 'react-native';
import type { z } from 'zod';
import { useRtl, useT } from '@/i18n';
import { ApiError } from '@/lib/api';
import { Banner, Button } from './components';
import { errorText, fieldErrorText } from './errors';
import { makeStyles, radius, space, TOUCH_MIN, useTheme } from './theme';

type Schema = z.ZodType<FieldValues, FieldValues>;

/** Schéma de chaque formulaire : les champs texte y lisent leur longueur maximale (même règle que l'API). */
const SCHEMAS = new WeakMap<object, Schema>();

export function useZodForm<S extends Schema>(
  schema: S,
  props: Omit<UseFormProps<z.input<S>, unknown, z.output<S>>, 'resolver'> = {},
): UseFormReturn<z.input<S>, unknown, z.output<S>> {
  const base = zodResolver(schema as never) as unknown as Resolver<z.input<S>, unknown, z.output<S>>;
  const resolver: Resolver<z.input<S>, unknown, z.output<S>> = (values, ctx, opts) => base(stripEmpty(values) as z.input<S>, ctx, opts);
  const form = useForm<z.input<S>, unknown, z.output<S>>({ mode: 'onTouched', ...props, resolver });
  SCHEMAS.set(form.control, schema);
  return form;
}

/** Erreurs de l'API : sous le bon champ quand elles sont détaillées, sinon en message global. */
export function applyServerErrors<T extends FieldValues>(form: UseFormReturn<T>, error: unknown): void {
  if (error instanceof ApiError) {
    const fields = Object.entries(error.fieldErrors).filter(([path]) => path in form.getValues());
    for (const [path, message] of fields) form.setError(path as Path<T>, { type: 'server', message });
    if (fields.length === 0) form.setError('root.server', { type: 'server', message: errorText(error) });
    return;
  }
  form.setError('root.server', { type: 'server', message: errorText(error) });
}

export function Form<TIn extends FieldValues, TOut>({ form, children }: { form: UseFormReturn<TIn, unknown, TOut>; children: ReactNode }) {
  return (
    <FormProvider {...(form as unknown as UseFormReturn<FieldValues>)}>
      <View style={{ gap: space.lg }}>
        <FormError />
        {children}
      </View>
    </FormProvider>
  );
}

function FormError() {
  const { formState } = useFormContext();
  const message = (formState.errors.root as { server?: { message?: string } } | undefined)?.server?.message;
  return message ? <Banner tone="danger" message={message} /> : null;
}

/** Bouton d'envoi : valide, appelle `onSubmit`, reporte les erreurs de l'API sur le formulaire. */
export function SubmitButton<TIn extends FieldValues, TOut>({
  form,
  onSubmit,
  title,
}: {
  form: UseFormReturn<TIn, unknown, TOut>;
  onSubmit: (values: TOut) => Promise<unknown>;
  title: string;
}) {
  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch (err) {
      applyServerErrors(form as unknown as UseFormReturn<FieldValues>, err);
    }
  });
  return <Button title={title} loading={form.formState.isSubmitting} onPress={() => void submit()} />;
}

function errorOf(errors: Record<string, unknown>, name: string): string | undefined {
  return (
    name.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown> | undefined)?.[k], errors) as
      { message?: string } | undefined
  )?.message;
}

/** Compteur « 54 / 60 » à partir de 80 % de la limite : on voit qu'on approche du maximum. */
function Counter({ length, max }: { length: number; max?: number }) {
  const { colors, text } = useTheme();
  const rtl = useRtl();
  if (max === undefined || length < max * 0.8) return null;
  return (
    <Text
      style={[text.small, { textAlign: rtl ? 'left' : 'right', color: length >= max ? colors.warning : colors.inkMuted }]}
      accessibilityLiveRegion="polite"
    >
      {length} / {max}
    </Text>
  );
}

function FieldShell({
  label,
  hint,
  error,
  counter,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  counter?: ReactNode;
  children: ReactNode;
}) {
  const { colors, text } = useTheme();
  return (
    <View style={{ gap: space.xs }}>
      <Text style={text.label}>{label}</Text>
      {children}
      {counter}
      {error ? (
        <Text style={[text.small, { color: colors.danger }]} accessibilityLiveRegion="polite">
          {fieldErrorText(error)}
        </Text>
      ) : (
        hint && <Text style={text.small}>{hint}</Text>
      )}
    </View>
  );
}

type FieldProps = { name: string; label: string; hint?: string } & Omit<TextInputProps, 'value' | 'onChangeText'>;

/**
 * Zone de saisie commune à tous les champs : le champ actif est bien visible (bordure et fond),
 * et un mot de passe peut être affiché pour vérifier ce qu'on a tapé.
 */
function Input({ error, secure = false, onFocus, onBlur, ...props }: TextInputProps & { error?: string; secure?: boolean }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const t = useT();
  const rtl = useRtl();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  return (
    <View style={[styles.inputBox, focused && styles.inputFocused, error ? styles.inputError : null]}>
      <TextInput
        placeholderTextColor={colors.inkSubtle}
        style={[styles.inputText, { textAlign: rtl ? 'right' : 'left' }]}
        secureTextEntry={secure && hidden}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        {...props}
      />
      {secure && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={hidden ? t.form.showPassword : t.form.hidePassword}
          hitSlop={8}
          onPress={() => setHidden((h) => !h)}
          style={styles.inputAction}
        >
          <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={22} color={colors.inkMuted} />
        </Pressable>
      )}
    </View>
  );
}

export function TextField({ name, label, hint, ...input }: FieldProps) {
  const { control, formState } = useFormContext();
  const error = errorOf(formState.errors, name);
  const maxLength = input.maxLength ?? maxLengthOf(SCHEMAS.get(control), name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <FieldShell
          label={label}
          hint={hint}
          error={error}
          counter={<Counter length={((field.value as string | undefined) ?? '').length} max={maxLength} />}
        >
          <Input
            accessibilityLabel={label}
            accessibilityHint={error ?? hint}
            value={(field.value as string | undefined) ?? ''}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={error}
            {...input}
            maxLength={maxLength}
          />
        </FieldShell>
      )}
    />
  );
}

/**
 * Saisie « affichée » différente de la valeur envoyée (téléphone, date) : on garde le texte tapé
 * et on transmet au formulaire la valeur normalisée, validée ensuite par le schéma partagé.
 */
function TransformedField({
  name,
  label,
  hint,
  toValue,
  toText,
  mask,
  ...input
}: FieldProps & { toValue: (t: string) => unknown; toText: (v: never) => string; mask?: (t: string) => string }) {
  const { control, formState } = useFormContext();
  const error = errorOf(formState.errors, name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <TransformedInput
          field={field}
          label={label}
          hint={hint}
          error={error}
          toValue={toValue}
          toText={toText}
          mask={mask}
          input={input}
        />
      )}
    />
  );
}

function TransformedInput({
  field,
  label,
  hint,
  error,
  toValue,
  toText,
  mask = (t) => t,
  input,
}: {
  field: { value: unknown; onChange: (v: unknown) => void; onBlur: () => void };
  label: string;
  hint?: string;
  error?: string;
  toValue: (t: string) => unknown;
  /** Valeur du formulaire → texte affiché (la valeur n'est jamais vide ici). */
  toText: (v: never) => string;
  /** Mise en forme pendant la frappe (ex. ajout automatique des « / » d'une date). */
  mask?: (t: string) => string;
  input: Omit<TextInputProps, 'value' | 'onChangeText'>;
}) {
  const [shown, setShown] = useState(() =>
    field.value === undefined || field.value === null || field.value === '' ? '' : toText(field.value as never),
  );
  return (
    <FieldShell label={label} hint={hint} error={error}>
      <Input
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        value={shown}
        onChangeText={(t) => {
          const masked = mask(t);
          setShown(masked);
          field.onChange(toValue(masked));
        }}
        onBlur={field.onBlur}
        error={error}
        {...input}
      />
    </FieldShell>
  );
}

/** Téléphone : « 06 12 34 56 78 » → +212612345678 (validé par PhoneE164). */
export function PhoneField(props: Omit<FieldProps, 'keyboardType'>) {
  const t = useT();
  return (
    <TransformedField
      keyboardType="phone-pad"
      autoComplete="tel"
      placeholder="06 12 34 56 78"
      hint={t.form.phoneHint}
      {...props}
      toValue={normalizePhone}
      toText={(v: string) => v}
    />
  );
}

/** Code d'activation remis au cabinet : majuscules et tiret ajoutés pendant la frappe. */
export function InvitationCodeField(props: Omit<FieldProps, 'keyboardType'>) {
  const t = useT();
  return (
    <TransformedField
      placeholder="XXXX-XXXX"
      hint={t.form.codeHint}
      autoCapitalize="characters"
      autoCorrect={false}
      autoComplete="off"
      maxLength={9}
      {...props}
      mask={maskInvitationCode}
      toValue={(v) => v}
      toText={(v: string) => maskInvitationCode(v)}
    />
  );
}

/** Date de naissance tapée « JJ/MM/AAAA » → 1990-04-12 (validée par BirthDate). */
export function DateField(props: Omit<FieldProps, 'keyboardType'>) {
  const t = useT();
  return (
    <TransformedField
      keyboardType="number-pad"
      placeholder={t.form.datePlaceholder}
      hint={t.form.dateHint}
      maxLength={10}
      {...props}
      mask={maskDateInput}
      toValue={frDateToIso}
      toText={(v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? formatBirthDate(v) : v)}
    />
  );
}

/**
 * Nombre (année, taille, poids) : virgule ou point acceptés (« 72,5 »), envoyé comme nombre.
 * Un texte qui n'est pas un nombre est transmis tel quel : le schéma partagé le refuse avec son message.
 */
export function NumberField({ decimal = false, ...props }: Omit<FieldProps, 'keyboardType'> & { decimal?: boolean }) {
  return (
    <TransformedField
      keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
      {...props}
      toValue={(t) => {
        const clean = t.trim().replace(',', '.');
        if (clean === '') return null;
        const n = Number(clean);
        return Number.isFinite(n) ? n : t;
      }}
      toText={(v: number) => String(v).replace('.', ',')}
    />
  );
}

/**
 * Mot de passe : affichable, et relié au gestionnaire de mots de passe du téléphone
 * (Google / iCloud) qui propose un mot de passe fort à l'inscription, l'enregistre et le
 * pré-remplit ensuite. Une fois connecté, l'application garde la session : pas besoin de le retaper.
 */
export function PasswordField({ isNew = false, ...props }: Omit<FieldProps, 'secureTextEntry'> & { isNew?: boolean }) {
  return (
    <SecureTextField
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete={isNew ? 'new-password' : 'current-password'}
      textContentType={isNew ? 'newPassword' : 'password'}
      passwordRules={isNew ? 'minlength: 12;' : undefined}
      {...props}
    />
  );
}

function SecureTextField({ name, label, hint, ...input }: FieldProps) {
  const { control, formState } = useFormContext();
  const error = errorOf(formState.errors, name);
  const maxLength = input.maxLength ?? maxLengthOf(SCHEMAS.get(control), name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <FieldShell
          label={label}
          hint={hint}
          error={error}
          counter={<Counter length={((field.value as string | undefined) ?? '').length} max={maxLength} />}
        >
          <Input
            secure
            accessibilityLabel={label}
            accessibilityHint={error ?? hint}
            value={(field.value as string | undefined) ?? ''}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={error}
            {...input}
            maxLength={maxLength}
          />
        </FieldShell>
      )}
    />
  );
}

/** Choix exclusif (sexe, lien familial…) : boutons accessibles comme boutons radio. */
export function ChoiceField({
  name,
  label,
  options,
}: {
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
}) {
  const { colors, text } = useTheme();
  const styles = useStyles();
  const { control, formState } = useFormContext();
  const error = errorOf(formState.errors, name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <FieldShell label={label} error={error}>
          <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.choices}>
            {options.map((o) => {
              const selected = field.value === o.value;
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="radio"
                  accessibilityLabel={o.label}
                  accessibilityState={{ checked: selected }}
                  onPress={() => field.onChange(o.value)}
                  style={[styles.choice, selected && styles.choiceSelected]}
                >
                  <Text style={[text.body, selected && { color: colors.primary, fontWeight: '600' }]}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </FieldShell>
      )}
    />
  );
}

const useStyles = makeStyles((colors) => ({
  inputBox: {
    minHeight: TOUCH_MIN,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  // Champ actif : bordure épaisse de la couleur principale et fond teinté, bien visible.
  inputFocused: { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.primarySoft },
  inputError: { borderColor: colors.danger },
  inputText: { flex: 1, minHeight: TOUCH_MIN, paddingHorizontal: space.md, fontSize: 17, color: colors.ink },
  inputAction: { paddingHorizontal: space.md, minHeight: TOUCH_MIN, justifyContent: 'center' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    minHeight: TOUCH_MIN - 8,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  choiceSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
}));
