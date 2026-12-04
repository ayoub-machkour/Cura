import { cn } from '@/lib/cn';

/** Logo Cura (même dessin que le favicon et l'icône de l'application mobile), vert de la marque. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7', className)} aria-hidden>
      <rect width="32" height="32" rx="8" className="fill-brand" />
      <path d="M14 8h4v6h6v4h-6v6h-4v-6H8v-4h6z" fill="#fff" />
    </svg>
  );
}
