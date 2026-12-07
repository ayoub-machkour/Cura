/**
 * Couche formulaire commune : TOUTE validation passe par les schémas Zod de @cura/shared,
 * les mêmes que l'API et que les contraintes de la base. Aucune règle n'est réécrite ici.
 *
 * - `useZodForm(schema)` : react-hook-form + schéma partagé ; les champs laissés vides
 *   deviennent « absents » (un email facultatif vide n'est pas un email invalide).
 * - `applyServerErrors` : une erreur 400 de l'API s'affiche sous le bon champ.
 * - `<Form>`, `<TextField>`, `<SelectField>`… : libellé, aide, erreur et accessibilité au même endroit.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import {
  type FieldValues,
  FormProvider,
  type Path,
  type RegisterOptions,
  type Resolver,
  type SubmitHandler,
  useForm,
  type UseFormProps,
  type Control,
  type UseFormReturn,
  useFormContext,
  useWatch,
} from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ApiError } from '@/lib/api/client';
import { cn } from '@/lib/cn';
import { maxLengthOf, normalizePhone, stripEmpty, validationText } from '@cura/shared';
import { errorMessage } from '@/components/ui/feedback';
import { useLocale, useText } from '@/i18n';
import { commonText } from '@/i18n/common';

type Schema = z.ZodType<FieldValues, FieldValues>;

/** Schéma de chaque formulaire : les champs y lisent leur longueur maximale (même règle que l'API). */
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

/**
 * Reporte les erreurs de l'API sur le formulaire : par champ quand l'API les détaille,
 * sinon en message global. Renvoie false si l'erreur n'a rien à voir avec ce formulaire.
 */
export function applyServerErrors<T extends FieldValues>(form: UseFormReturn<T, unknown, never> | UseFormReturn<T>, error: unknown): void {
  const f = form as UseFormReturn<T>;
  if (error instanceof ApiError) {
    const fields = Object.entries(error.fieldErrors).filter(([path]) => path in f.getValues());
    for (const [path, message] of fields) f.setError(path as Path<T>, { type: 'server', message });
    if (fields.length === 0) f.setError('root.server', { type: 'server', message: errorMessage(error) });
    return;
  }
  f.setError('root.server', { type: 'server', message: errorMessage(error) });
}

export function Form<TIn extends FieldValues, TOut>({
  form,
  onSubmit,
  children,
  className,
}: {
  form: UseFormReturn<TIn, unknown, TOut>;
  onSubmit: SubmitHandler<TOut>;
  children: ReactNode;
  className?: string;
}) {
  const submit = async (values: TOut) => {
    try {
      await onSubmit(values);
    } catch (err) {
      applyServerErrors(form as never, err);
    }
  };
  return (
    <FormProvider {...(form as UseFormReturn<FieldValues>)}>
      <form noValidate onSubmit={form.handleSubmit(submit as SubmitHandler<TOut>)} className={cn('space-y-4', className)}>
        <FormError />
        {children}
      </form>
    </FormProvider>
  );
}

/** Erreur globale (non rattachée à un champ) renvoyée par l'API. */
export function FormError() {
  const { formState } = useFormContext();
  const message = (formState.errors.root as { server?: { message?: string } } | undefined)?.server?.message;
  return message ? <Alert tone="danger">{message}</Alert> : null;
}

function fieldError(errors: Record<string, unknown>, name: string): string | undefined {
  const err = name.split('.').reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], errors) as
    { message?: string } | undefined;
  return err?.message;
}

/** Libellé + contrôle + aide + erreur, reliés pour les lecteurs d'écran. */
export function Field({
  label,
  hint,
  error,
  required,
  counter,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  /** Compteur « 54 / 60 », affiché près de la limite. */
  counter?: ReactNode;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const locale = useLocale();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block font-medium">
        {label}
        {required && (
          <span className="text-danger" aria-hidden>
            {' '}
            *
          </span>
        )}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {error && (
        <p id={errorId} className="text-xs text-danger">
          {validationText(error, locale)}
        </p>
      )}
      {hint && !error && (
        <p id={hintId} className="text-xs text-ink-muted">
          {hint}
        </p>
      )}
      {counter}
    </div>
  );
}

interface BoundProps {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
  rules?: RegisterOptions;
}

function useBound(name: string, rules?: RegisterOptions) {
  const { register, formState, control } = useFormContext();
  return { reg: register(name, rules), error: fieldError(formState.errors, name), control };
}

/**
 * Longueur maximale du champ, lue dans le schéma partagé : on ne peut pas taper au-delà,
 * et un compteur apparaît à partir de 80 % de la limite.
 */
function useLength(name: string, control: Control, explicit: number | undefined, fromSchema = true) {
  const max = explicit ?? (fromSchema ? maxLengthOf(SCHEMAS.get(control), name) : undefined);
  const value = useWatch({ control, name, disabled: max === undefined }) as unknown;
  const length = typeof value === 'string' ? value.length : 0;
  const counter =
    max !== undefined && length >= max * 0.8 ? (
      <p className={cn('text-end text-xs tabular-nums', length >= max ? 'text-warning' : 'text-ink-muted')} aria-live="polite">
        {length} / {max}
      </p>
    ) : undefined;
  return { maxLength: max, counter };
}

export function TextField({
  name,
  label,
  hint,
  required,
  className,
  rules,
  ...input
}: BoundProps & Omit<ComponentProps<typeof Input>, 'name'>) {
  const { reg, error, control } = useBound(name, rules);
  // Téléphone et nombres : la valeur envoyée n'est pas celle tapée (« 06 12… » → +212…), pas de borne ici.
  const textual =
    input.type === undefined || input.type === 'text' || input.type === 'email' || input.type === 'password' || input.type === 'search';
  const { maxLength, counter } = useLength(name, control, input.maxLength, textual);
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className} counter={counter}>
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-required={required || undefined}
          {...input}
          maxLength={maxLength}
          {...reg}
        />
      )}
    </Field>
  );
}

/**
 * Mot de passe : bouton pour afficher les caractères tapés (on vérifie ce qu'on a saisi au lieu de
 * se tromper deux fois) et avertissement visible quand les majuscules sont verrouillées.
 */
export function PasswordField({
  name,
  label,
  hint,
  required,
  className,
  ...input
}: BoundProps & Omit<ComponentProps<typeof Input>, 'name' | 'type'>) {
  const { reg, error } = useBound(name);
  const t = useText(commonText);
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const watchCaps = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState?.('CapsLock') ?? false);
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      {({ id, describedBy, invalid }) => (
        <>
          <div className="relative">
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid || undefined}
              aria-required={required || undefined}
              {...input}
              type={visible ? 'text' : 'password'}
              className="pe-10"
              onKeyDown={watchCaps}
              onKeyUp={watchCaps}
              {...reg}
              onBlur={(e) => {
                setCapsLock(false);
                void reg.onBlur(e);
              }}
            />
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-pressed={visible}
              aria-label={visible ? t.secret.hide : t.secret.show}
              title={visible ? t.secret.hide : t.secret.show}
              className="absolute inset-y-0 end-0 flex w-10 cursor-pointer items-center justify-center rounded-e-md text-ink-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none"
            >
              {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </button>
          </div>
          {capsLock && (
            <p role="status" className="text-xs font-medium text-warning">
              {t.secret.capsLock}
            </p>
          )}
        </>
      )}
    </Field>
  );
}

export function NumberField(props: BoundProps & Omit<ComponentProps<typeof Input>, 'name' | 'type'>) {
  return (
    <TextField
      {...props}
      type="number"
      inputMode="numeric"
      // Valeur par défaut null (champ facultatif vide) : elle reste null, jamais Number(null) = 0.
      rules={{ ...props.rules, setValueAs: (v: string | number | null | undefined) => (v === '' ? undefined : v == null ? v : Number(v)) }}
    />
  );
}

/** Téléphone : accepte « 06 12 34 56 78 », envoie +212612345678 (validé par PhoneE164). */
export function PhoneField(props: BoundProps & Omit<ComponentProps<typeof Input>, 'name' | 'type'>) {
  const t = useText(commonText);
  return (
    <TextField
      type="tel"
      dir="ltr"
      autoComplete="tel"
      placeholder="06 12 34 56 78"
      hint={t.phoneHint}
      {...props}
      rules={{ ...props.rules, setValueAs: (v: string) => (typeof v === 'string' ? normalizePhone(v) : v) }}
    />
  );
}

export function TextareaField({
  name,
  label,
  hint,
  required,
  className,
  rules,
  ...input
}: BoundProps & Omit<ComponentProps<typeof Textarea>, 'name'>) {
  const { reg, error, control } = useBound(name, rules);
  const { maxLength, counter } = useLength(name, control, input.maxLength);
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className} counter={counter}>
      {({ id, describedBy, invalid }) => (
        <Textarea id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} {...input} maxLength={maxLength} {...reg} />
      )}
    </Field>
  );
}

export function SelectField({
  name,
  label,
  hint,
  required,
  className,
  rules,
  options,
  placeholder,
  ...select
}: BoundProps &
  Omit<ComponentProps<typeof Select>, 'name'> & {
    options: readonly { value: string; label: string; disabled?: boolean }[];
    placeholder?: string;
  }) {
  const { reg, error } = useBound(name, rules);
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      {({ id, describedBy, invalid }) => (
        <Select id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} {...select} {...reg}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

export function CheckboxField({ name, label, hint, rules }: Omit<BoundProps, 'required' | 'className'>) {
  const { reg, error } = useBound(name, rules);
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex items-center gap-2 font-medium">
        <input id={id} type="checkbox" className="size-4 accent-primary" {...reg} />
        {label}
      </label>
      {(error ?? hint) && <p className={cn('text-xs', error ? 'text-danger' : 'text-ink-muted')}>{error ?? hint}</p>}
    </div>
  );
}
