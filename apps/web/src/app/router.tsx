import { Construction } from 'lucide-react';
import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { EmptyState } from '@/components/ui/feedback';
import { AgendaPage } from '@/features/agenda/AgendaPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { PatientsSection } from '@/features/patients/PatientsSection';
import { QueuePage } from '@/features/queue/QueuePage';
import { LinkRequestsPage } from '@/features/records/LinkRequestsPage';
import { ServicesPage } from '@/features/services/ServicesPage';
import { SlotsPage } from '@/features/slots/SlotsPage';
import { StaffPage } from '@/features/staff/StaffPage';
import { AppShell } from './AppShell';
import { RequireRole, RequireSession } from './guards';
import { NAVIGATION } from './navigation';

/** Pages par chemin de navigation. Une entrée absente affiche « en préparation ». */
const PAGES: Partial<Record<string, ReactNode>> = {
  '/file': <QueuePage />,
  '/agenda': <AgendaPage />,
  '/patients': <PatientsSection />,
  '/rapprochements': <LinkRequestsPage />,
  '/soins': <ServicesPage />,
  '/creneaux': <SlotsPage />,
  '/personnel': <StaffPage />,
};

function Pending() {
  return (
    <EmptyState icon={<Construction />} title="Page en préparation">
      Cette section arrive dans une prochaine version.
    </EmptyState>
  );
}

export const routes: RouteObject[] = [
  { path: '/connexion', element: <LoginPage /> },
  {
    path: '/',
    element: (
      <RequireSession>
        <AppShell />
      </RequireSession>
    ),
    children: [
      { index: true, element: <Navigate to="/file" replace /> },
      ...NAVIGATION.map((item) => ({
        path: `${item.path.slice(1)}/*`,
        element: <RequireRole roles={item.roles}>{PAGES[item.path] ?? <Pending />}</RequireRole>,
      })),
      { path: '*', element: <Navigate to="/file" replace /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
