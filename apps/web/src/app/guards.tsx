import { ShieldX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { CurrentUserContext, isStaff, useSession } from '@/features/auth/session';
import { canSee, type NavItem } from './navigation';
import { useLocalePreference, useText } from '@/i18n';
import { authText } from '@/features/auth/text';
import { commonText } from '@/i18n/common';

/** Sans session du personnel → écran de connexion, en mémorisant la page demandée. */
export function RequireSession({ children }: { children: ReactNode }) {
  const session = useSession();
  const location = useLocation();
  const opening = authText[useLocalePreference()].opening;
  if (session.isPending) return <Spinner label={opening} className="min-h-screen" />;
  if (session.isError) return <ErrorState error={session.error} onRetry={() => void session.refetch()} />;
  if (!isStaff(session.data)) {
    return <Navigate to="/connexion" replace state={{ from: location.pathname + location.search }} />;
  }
  return <CurrentUserContext.Provider value={session.data}>{children}</CurrentUserContext.Provider>;
}

/** Page réservée à certains rôles (l'API refuse de toute façon : ici, on évite une page vide). */
export function RequireRole({ item, children }: { item: NavItem; children: ReactNode }) {
  const { data } = useSession();
  const t = useText(commonText);
  if (!isStaff(data) || !canSee(item, data)) {
    return (
      <EmptyState icon={<ShieldX />} title={t.restricted}>
        {t.restrictedDetail}
      </EmptyState>
    );
  }
  return children;
}
