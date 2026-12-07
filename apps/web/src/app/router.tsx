import { type ComponentType, lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { Spinner } from '@/components/ui/feedback';
import { LoginPage } from '@/features/auth/LoginPage';
import { SetupPage } from '@/features/auth/SetupPage';
import { ForgotPasswordPage, ResetPasswordPage } from '@/features/auth/PasswordResetPages';
import { VerifyPage } from '@/features/document-verification/VerifyPage';
import { AppointmentActionPage, ManageAppointmentsPage } from '@/features/appointment-actions/AppointmentActionPage';
import { AppShell } from './AppShell';
import { RouteError } from './RouteError';
import { RequireRole, RequireSession } from './guards';
import { NAVIGATION, type NavPath } from './navigation';

/** Chaque section est chargée à la demande : l'écran de connexion et la file s'ouvrent plus vite. */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(async () => ({ default: (await load())[name] }));

/** Une page par entrée du menu : un oubli est une erreur de compilation. */
const PAGES: Record<NavPath, ComponentType> = {
  '/premiers-pas': page(() => import('@/features/getting-started/GettingStartedPage'), 'GettingStartedPage'),
  '/file': page(() => import('@/features/queue/QueuePage'), 'QueuePage'),
  '/tableau-de-bord': page(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage'),
  '/agenda': page(() => import('@/features/agenda/AgendaPage'), 'AgendaPage'),
  '/patients': page(() => import('@/features/patients/PatientsSection'), 'PatientsSection'),
  '/rapprochements': page(() => import('@/features/records/LinkRequestsPage'), 'LinkRequestsPage'),
  '/caisse': page(() => import('@/features/billing/CashPage'), 'CashPage'),
  '/soins': page(() => import('@/features/services/ServicesPage'), 'ServicesPage'),
  '/profil-medecin': page(() => import('@/features/doctor-profile/DoctorProfilePage'), 'DoctorProfilePage'),
  '/papier-en-tete': page(() => import('@/features/medical-documents/LetterheadPage'), 'LetterheadPage'),
  '/creneaux': page(() => import('@/features/slots/SlotsPage'), 'SlotsPage'),
  '/fermetures': page(() => import('@/features/closures/ClosuresPage'), 'ClosuresPage'),
  '/equipe': page(() => import('@/features/team/TeamPage'), 'TeamPage'),
};

export const routes: RouteObject[] = [
  { path: '/connexion', element: <LoginPage />, errorElement: <RouteError /> },
  { path: '/installation', element: <SetupPage />, errorElement: <RouteError /> },
  { path: '/mot-de-passe-oublie', element: <ForgotPasswordPage />, errorElement: <RouteError /> },
  { path: '/mot-de-passe/nouveau', element: <ResetPasswordPage />, errorElement: <RouteError /> },
  // Liens des emails de rappel : pages publiques (sans compte), dans la langue du patient.
  { path: '/rendez-vous/action', element: <AppointmentActionPage />, errorElement: <RouteError /> },
  { path: '/rendez-vous', element: <ManageAppointmentsPage />, errorElement: <RouteError /> },
  // QR code des documents imprimés : vérification publique (sans compte), sans contenu médical.
  { path: '/verifier', element: <VerifyPage />, errorElement: <RouteError /> },
  { path: '/verifier/:code', element: <VerifyPage />, errorElement: <RouteError /> },
  {
    path: '/',
    errorElement: <RouteError />,
    element: (
      <RequireSession>
        <AppShell />
      </RequireSession>
    ),
    children: [
      { index: true, element: <Navigate to="/file" replace /> },
      ...NAVIGATION.map((item) => {
        const Page = PAGES[item.path];
        return {
          path: `${item.path.slice(1)}/*`,
          element: (
            <RequireRole item={item}>
              <Suspense fallback={<Spinner />}>
                <Page />
              </Suspense>
            </RequireRole>
          ),
        };
      }),
      { path: '*', element: <Navigate to="/file" replace /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
