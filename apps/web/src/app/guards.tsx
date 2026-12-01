import { ShieldX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { CurrentUserContext, isStaff, type StaffRole, useSession } from '@/features/auth/session';

/** Sans session du personnel → écran de connexion, en mémorisant la page demandée. */
export function RequireSession({ children }: { children: ReactNode }) {
  const session = useSession();
  const location = useLocation();
  if (session.isPending) return <Spinner label="Ouverture de la session…" className="min-h-screen" />;
  if (session.isError) return <ErrorState error={session.error} onRetry={() => void session.refetch()} />;
  if (!isStaff(session.data)) {
    return <Navigate to="/connexion" replace state={{ from: location.pathname + location.search }} />;
  }
  return <CurrentUserContext.Provider value={session.data}>{children}</CurrentUserContext.Provider>;
}

/** Page réservée à certains rôles (l'API refuse de toute façon : ici, on évite une page vide). */
export function RequireRole({ roles, children }: { roles: readonly StaffRole[]; children: ReactNode }) {
  const { data } = useSession();
  if (!isStaff(data) || !roles.includes(data.role)) {
    return (
      <EmptyState icon={<ShieldX />} title="Accès réservé">
        Votre rôle ne permet pas d’accéder à cette page.
      </EmptyState>
    );
  }
  return children;
}
