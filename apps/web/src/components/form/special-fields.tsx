import { type ReactNode, useEffect, useState } from 'react';
import { useController, useFormContext } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { Field } from './form';

/** Centimes (valeur du formulaire, contrat de l'API) ↔ texte saisi en dirhams (« 250 », « 250,50 »). */
export const centsToInput = (cents: number | undefined) =>
  cents === undefined || Number.isNaN(cents) ? '' : (cents / 100).toFixed(2).replace('.', ',');
export function inputToCents(text: string): number | undefined {
  const normalized = text.trim().replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return undefined;
  if (!/^\d+(\.\d{0,2})?$/.test(normalized)) return Number.NaN;
  return Math.round(Number(normalized) * 100);
}

/** Montant saisi en dirhams, stocké en centimes : aucun arrondi flottant dans la base. */
export function MoneyField({
  name,
  label,
  hint,
  required,
  currency = 'MAD',
}: {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  required?: boolean;
  currency?: string;
}) {
  const { control } = useFormContext();
  const { field, fieldState } = useController({ name, control });
  const [text, setText] = useState(() => centsToInput(field.value as number | undefined));
  // Réinitialisation du formulaire : on resynchronise l'affichage.
  useEffect(() => {
    // Object.is : une saisie invalide (NaN) ne doit pas effacer ce que l'utilisateur a tapé.
    if (!Object.is(inputToCents(text), field.value)) setText(centsToInput(field.value as number | undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule une valeur externe doit resynchroniser
  }, [field.value]);
  const t = useText(commonText);
  const error = Number.isNaN(field.value) ? t.invalidAmount : fieldState.error?.message;
  return (
    <Field label={label} hint={hint} error={error} required={required}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <Input
            id={id}
            inputMode="decimal"
            value={text}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onChange={(e) => {
              setText(e.target.value);
              field.onChange(inputToCents(e.target.value));
            }}
            onBlur={field.onBlur}
            className="pe-14"
          />
          <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-ink-muted">{currency}</span>
        </div>
      )}
    </Field>
  );
}

/** Couleur d'affichage dans l'agenda (#RRGGBB, validée par HexColor). */
export function ColorField({ name, label }: { name: string; label: ReactNode }) {
  const { register, formState } = useFormContext();
  const error = (formState.errors[name] as { message?: string } | undefined)?.message;
  return (
    <Field label={label} error={error}>
      {({ id, describedBy }) => (
        <input
          id={id}
          type="color"
          aria-describedby={describedBy}
          className="h-9 w-16 cursor-pointer rounded-md border border-border-strong bg-surface p-1"
          {...register(name)}
        />
      )}
    </Field>
  );
}
