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
import { type ComponentProps, type ReactNode, useId } from 'react';
import {
  type FieldValues,
  FormProvider,
  type Path,
  type RegisterOptions,
  type Resolver,
  type SubmitHandler,
  useForm,
  type UseFormProps,
  type UseFormReturn,
  useFormContext,
} from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ApiError } from '@/lib/api/client';
import { UserFacingError } from '@/lib/errors';
import { cn } from '@/lib/cn';
import { normalizePhone } from '@cura/shared';

/** '' → undefined, récursivement : un champ facultatif laissé vide est simplement absent. */
export function stripEmpty(value: unknown): unknown {
  if (value === '') return undefined;
  if (Array.isArray(value)) return value.map(stripEmpty);
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripEmpty(v)]));
  }
  return value;
}

type Schema = z.ZodType<FieldValues, FieldValues>;

export function useZodForm<S extends Schema>(
  schema: S,
  props: Omit<UseFormProps<z.input<S>, unknown, z.output<S>>, 'resolver'> = {},
): UseFormReturn<z.input<S>, unknown, z.output<S>> {
  const base = zodResolver(schema as never) as unknown as Resolver<z.input<S>, unknown, z.output<S>>;
  const resolver: Resolver<z.input<S>, unknown, z.output<S>> = (values, ctx, opts) => base(stripEmpty(values) as z.input<S>, ctx, opts);
  return useForm<z.input<S>, unknown, z.output<S>>({ mode: 'onTouched', ...props, resolver });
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
    if (fields.length === 0) f.setError('root.server', { type: 'server', message: error.message });
    return;
  }
  const message = error instanceof UserFacingError ? error.message : 'Une erreur inattendue est survenue.';
  f.setError('root.server', { type: 'server', message });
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
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
  className?: string;
}) {
  const id = useId();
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
          {error}
        </p>
      )}
      {hint && !error && (
        <p id={hintId} className="text-xs text-ink-muted">
          {hint}
        </p>
      )}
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
  const { register, formState } = useFormContext();
  return { reg: register(name, rules), error: fieldError(formState.errors, name) };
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
  const { reg, error } = useBound(name, rules);
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-required={required || undefined}
          {...input}
          {...reg}
        />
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
      rules={{ ...props.rules, setValueAs: (v: string) => (v === '' ? undefined : Number(v)) }}
    />
  );
}

/** Téléphone : accepte « 06 12 34 56 78 », envoie +212612345678 (validé par PhoneE164). */
export function PhoneField(props: BoundProps & Omit<ComponentProps<typeof Input>, 'name' | 'type'>) {
  return (
    <TextField
      type="tel"
      autoComplete="tel"
      placeholder="06 12 34 56 78"
      hint="Format marocain ou international (+33…)"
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
  const { reg, error } = useBound(name, rules);
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      {({ id, describedBy, invalid }) => (
        <Textarea id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} {...input} {...reg} />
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
