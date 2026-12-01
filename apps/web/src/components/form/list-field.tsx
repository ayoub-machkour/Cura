import { Plus, X } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { useController, useFormContext } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Liste de libellés courts (allergies, traitements…) : saisie + Entrée, retrait d'un clic.
 * Les règles (longueur, nombre maximal, doublons) restent celles du schéma partagé ;
 * l'erreur d'un élément précis s'affiche sous la liste.
 */
export function ListField({ name, label, hint, placeholder }: { name: string; label: ReactNode; hint?: ReactNode; placeholder?: string }) {
  const { control } = useFormContext();
  const { field, fieldState } = useController({ name, control });
  const items = (field.value as string[] | undefined) ?? [];
  const [draft, setDraft] = useState('');
  const id = useId();

  const add = () => {
    const value = draft.trim();
    if (!value) return;
    field.onChange([...items, value]);
    setDraft('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  };
  // Erreur globale (trop d'éléments) ou d'un élément (trop long, balise HTML…).
  const itemErrors = Array.isArray(fieldState.error) ? (fieldState.error as ({ message?: string } | undefined)[]) : [];
  const error = fieldState.error?.message ?? itemErrors.find((e) => e?.message)?.message;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={typeof label === 'string' ? `Liste : ${label}` : undefined}>
          {items.map((item, i) => (
            <li
              key={`${item}-${i}`}
              className={`inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs font-medium ${itemErrors[i] ? 'bg-danger-soft text-danger' : 'bg-surface-muted'}`}
            >
              {item}
              <button
                type="button"
                aria-label={`Retirer ${item}`}
                onClick={() => field.onChange(items.filter((_, j) => j !== i))}
                className="cursor-pointer rounded-full p-0.5 text-ink-muted hover:bg-border hover:text-ink"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={field.onBlur}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
        />
        <Button variant="secondary" onClick={add} aria-label={`Ajouter à ${typeof label === 'string' ? label : 'la liste'}`}>
          <Plus className="size-4" />
        </Button>
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}
