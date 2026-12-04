import { formatBirthDate } from '@cura/shared';
import { LogOut } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { Select } from '@/components/ui/input';
import { useCurrentUser, useLogout } from '@/features/auth/session';
import { DoctorProvider, doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { cn } from '@/lib/cn';
import { LogoMark } from '@/components/ui/logo';
import { ThemeSwitcher } from '@/components/ui/theme-switcher';
import { NotificationsMenu, NotificationsProvider } from '@/features/notifications/notifications';
import { RealtimeProvider } from '@/lib/realtime';
import { navigationFor, ROLE_LABELS } from './navigation';

function Logo() {
  return (
    <div className="flex items-center gap-2 px-2">
      <LogoMark />
      <span className="text-base font-semibold tracking-tight">Cura</span>
    </div>
  );
}

function DoctorPicker() {
  const { doctors, doctor, canChoose, select } = useDoctorContext();
  if (!doctor) return null;
  if (!canChoose) return <span className="font-medium">{doctorName(doctor)}</span>;
  return (
    <label className="flex items-center gap-2">
      <span className="text-ink-muted">Médecin</span>
      <Select value={doctor.id} onChange={(e) => select(e.target.value)} className="w-56">
        {doctors.map((d) => (
          <option key={d.id} value={d.id}>
            {doctorName(d)} · {d.specialty}
          </option>
        ))}
      </Select>
    </label>
  );
}

export function AppShell() {
  const user = useCurrentUser();
  const logout = useLogout();
  return (
    <DoctorProvider>
      <RealtimeProvider>
        <NotificationsProvider>
          <div className="flex min-h-screen">
            <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-border bg-surface">
              <div className="flex h-14 items-center border-b border-border px-3">
                <Logo />
              </div>
              <nav aria-label="Navigation principale" className="flex-1 space-y-0.5 overflow-y-auto p-3">
                {navigationFor(user).map(({ path, label, icon: Icon }) => (
                  <NavLink
                    key={path}
                    to={path}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-md px-3 py-2 font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink',
                        isActive && 'bg-primary-soft text-primary hover:bg-primary-soft hover:text-primary',
                      )
                    }
                  >
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </NavLink>
                ))}
              </nav>
              <div className="border-t border-border p-3">
                <p className="truncate px-2 font-medium" title={user.email}>
                  {user.email}
                </p>
                <p className="px-2 text-xs text-ink-muted">{ROLE_LABELS[user.role]}</p>
                <div className="mt-3 px-2">
                  <ThemeSwitcher />
                </div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  disabled={logout.isPending}
                  className="mt-2 flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  <LogOut className="size-4" aria-hidden />
                  Se déconnecter
                </button>
              </div>
            </aside>
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="sticky top-0 z-10 flex h-14 items-center justify-end gap-4 border-b border-border bg-surface/95 px-6 backdrop-blur">
                {user.access && (
                  <span role="status" className="mr-auto rounded-full bg-warning-soft px-3 py-1 text-xs font-medium text-warning">
                    Accès {user.access.kind === 'replacement' ? 'remplaçant' : 'stagiaire'} jusqu’au {formatBirthDate(user.access.endsOn)}
                  </span>
                )}
                <DoctorPicker />
                <NotificationsMenu />
              </header>
              <main className="flex-1 p-6">
                <Outlet />
              </main>
            </div>
          </div>
        </NotificationsProvider>
      </RealtimeProvider>
    </DoctorProvider>
  );
}
