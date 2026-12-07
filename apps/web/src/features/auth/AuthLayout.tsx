import { BellRing, ListOrdered, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { LanguageSwitcher } from '@/components/ui/language-switcher';
import { LogoMark } from '@/components/ui/logo';
import { cn } from '@/lib/cn';
import { useText } from '@/i18n';
import { authText } from './text';

/**
 * Pages hors de l'espace connecté (connexion, installation) : à gauche, sur grand écran, ce que
 * fait Cura en trois points ; à droite le formulaire. Sur téléphone, le formulaire seul, sous le logo.
 */
export function AuthLayout({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const t = useText(authText);
  const points = [
    { icon: ListOrdered, text: t.brandPoints.queue },
    { icon: BellRing, text: t.brandPoints.reminders },
    { icon: ShieldCheck, text: t.brandPoints.privacy },
  ];
  return (
    <div className="flex min-h-screen bg-canvas">
      <aside className="relative hidden w-[42%] max-w-xl flex-col justify-between overflow-hidden bg-brand p-10 text-white lg:flex">
        {/* Motif discret : des croix de la marque, sans image à charger. */}
        <svg className="pointer-events-none absolute -end-24 -top-24 size-96 opacity-10" viewBox="0 0 32 32" aria-hidden>
          <path d="M14 4h4v10h10v4H18v10h-4V18H4v-4h10z" fill="currentColor" />
        </svg>
        <div className="relative flex items-center gap-3">
          <svg viewBox="0 0 32 32" className="size-10" aria-hidden>
            <rect width="32" height="32" rx="8" fill="#fff" />
            <path d="M14 8h4v6h6v4h-6v6h-4v-6H8v-4h6z" className="fill-brand" />
          </svg>
          <span className="text-xl font-semibold tracking-tight">{t.app}</span>
        </div>
        <div className="relative space-y-8">
          <div className="space-y-3">
            <p className="text-3xl leading-tight font-semibold">{t.brandTitle}</p>
            <p className="text-base text-white/80">{t.brandIntro}</p>
          </div>
          <ul className="space-y-4">
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/15">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="pt-1.5 text-white/90">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-white/70">{t.brandFooter}</p>
      </aside>

      <main className="flex flex-1 flex-col">
        <div className="flex justify-end p-4">
          <div className="w-44">
            <LanguageSwitcher />
          </div>
        </div>
        <div className={cn('mx-auto flex w-full flex-1 flex-col justify-center px-6 pb-12', wide ? 'max-w-xl' : 'max-w-sm')}>
          <div className="mb-6 flex items-center gap-2 lg:hidden">
            <LogoMark className="size-9" />
            <span className="text-lg font-semibold tracking-tight">{t.app}</span>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
