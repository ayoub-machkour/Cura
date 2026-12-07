/**
 * Champ texte avec une liste de suggestions (combobox ARIA) : on tape le début d'un mot, on
 * choisit à la souris ou avec les flèches + Entrée. Le texte libre reste toujours possible :
 * la liste aide à écrire, elle n'impose rien.
 */
import { type ReactNode, useId, useState, type KeyboardEvent } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { TextField } from '@/components/form/form';
import { cn } from '@/lib/cn';

export function SuggestField<T>({
  name,
  label,
  hint,
  required,
  maxLength,
  suggest,
  optionKey,
  renderOption,
  onPick,
  listLabel,
}: {
  name: string;
  label: string;
  hint?: string;
  required?: boolean;
  maxLength?: number;
  /** Suggestions pour le texte tapé (une saisie vide peut proposer les plus courantes). */
  suggest: (value: string) => readonly T[];
  optionKey: (item: T) => string;
  renderOption: (item: T) => ReactNode;
  /** Remplit le formulaire avec la suggestion choisie. */
  onPick: (item: T) => void;
  /** Nom de la liste pour les lecteurs d'écran. */
  listLabel: (value: string) => string;
}) {
  const { control } = useFormContext();
  const value = (useWatch({ control, name }) as string | undefined) ?? '';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = open ? suggest(value) : [];
  const expanded = results.length > 0;

  const pick = (item: T) => {
    onPick(item);
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(0);
      } else setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp' && expanded) {
      e.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && expanded) {
      e.preventDefault();
      pick(results[active] ?? results[0]!);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      // Fermer la liste seulement, pas la fenêtre qui contient le champ.
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <TextField
        name={name}
        label={label}
        hint={hint}
        required={required}
        maxLength={maxLength}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
        onInput={() => {
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={listLabel(value)}
        hidden={!expanded}
        className="absolute inset-x-0 top-[4.25rem] z-20 max-h-80 overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-lg"
      >
        {results.map((item, i) => (
          <li
            key={optionKey(item)}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            // mousedown : choisir avant que le champ ne perde le focus.
            onMouseDown={(e) => {
              e.preventDefault();
              pick(item);
            }}
            onMouseEnter={() => setActive(i)}
            className={cn('cursor-pointer px-3 py-2 text-sm', i === active && 'bg-primary-soft')}
          >
            {renderOption(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}
