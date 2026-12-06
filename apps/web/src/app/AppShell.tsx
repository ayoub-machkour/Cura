import { formatBirthDate } from '@cura/shared';
import { KeyRound, LogOut } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Select } from '@/components/ui/input';
import { Dialog } from '@/components/ui/dialog';
import { ChangePasswordForm } from '@/features/auth/ChangePassword';
import { staffName, useCurrentUser, useLogout } from '@/features/auth/session';
import { authText } from '@/features/auth/text';
import { DoctorProvider, doctorName, useDoctorContext } from '@/features/doctors/doctor-context';
import { cn } from '@/lib/cn';
import { LogoMark } from '@/components/ui/logo';
import { LanguageSwitcher } from '@/components/ui/language-switcher';
import { ThemeSwitcher } from '@/components/ui/theme-switcher';
import { canChooseLocale, LocaleProvider, useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { NotificationsMenu, NotificationsProvider } from '@/features/notifications/notifications';
import { RealtimeProvider } from '@/lib/realtime';
import { IntercomAlerts, IntercomButton } from '@/features/intercom/Intercom';
import { useFlag } from '@/features/getting-started/progress';
import { navigationFor } from './navigation';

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
  const t = useText(commonText);
  if (!doctor) return null;
  if (!canChoose) return <span className="font-medium">{doctorName(doctor)}</span>;
  return (
    <label className="flex items-center gap-2">
      <span className="text-ink-muted">{t.doctor}</span>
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
  // Langue de l'utilisateur (darija possible pour le secrétariat) appliquée à tout l'espace.
  return (
    <LocaleProvider role={user.role}>
      <Shell />
    </LocaleProvider>
  );
}

function Shell() {
  const user = useCurrentUser();
  const logout = useLogout();
  const t = useText(commonText);
  const auth = useText(authText);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // Les 5 premiers pas faits : l'entrée quitte le menu (la page reste joignable par son adresse).
  const startDone = useFlag('done', user.doctorId);
  const nav = navigationFor(user).filter((item) => !(item.path === '/premiers-pas' && startDone));
  return (
    <DoctorProvider>
      <RealtimeProvider>
        <NotificationsProvider>
          <div className="flex min-h-screen">
            <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-e border-border bg-surface">
              <div className="flex h-14 items-center border-b border-border px-3">
                <Logo />
              </div>
              <nav aria-label={t.mainNavigation} className="flex-1 space-y-0.5 overflow-y-auto p-3">
                {nav.map(({ path, icon: Icon }) => (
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
                    {t.nav[path]}
                  </NavLink>
                ))}
              </nav>
              <div className="border-t border-border p-3">
                {/* Chacun voit qui est connecté sur ce poste : son nom, sinon son email. */}
                <p className="truncate px-2 font-medium" title={user.email}>
                  {staffName(user) ?? user.email}
                </p>
                <p className="truncate px-2 text-xs text-ink-muted" title={user.email}>
                  {t.roles[user.role]}
                  {staffName(user) && ` · ${user.email}`}
                </p>
                <div className="mt-3 space-y-2 px-2">
                  <ThemeSwitcher />
                </div>
                <button
                  type="button"
                  onClick={() => setPasswordOpen(true)}
                  className="mt-2 flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  <KeyRound className="size-4" aria-hidden />
                  {auth.changePassword}
                </button>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  disabled={logout.isPending}
                  className="mt-2 flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  <LogOut className="size-4 rtl:rotate-180" aria-hidden />
                  {t.signOut}
                </button>
              </div>
            </aside>
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="sticky top-0 z-10 flex h-14 items-center justify-end gap-4 border-b border-border bg-surface/95 px-6 backdrop-blur">
                {user.access && (
                  <span role="status" className="me-auto rounded-full bg-warning-soft px-3 py-1 text-xs font-medium text-warning">
                    {t.access(user.access.kind === 'replacement', formatBirthDate(user.access.endsOn))}
                  </span>
                )}
                <DoctorPicker />
                {canChooseLocale(user.role) && (
                  <div className="w-44">
                    <LanguageSwitcher />
                  </div>
                )}
                <IntercomButton />
                <NotificationsMenu />
              </header>
              <main className="flex-1 p-6">
                <Outlet />
              </main>
            </div>
          </div>
          <IntercomAlerts />
          <Dialog open={passwordOpen} onOpenChange={setPasswordOpen} title={auth.changePassword} description={auth.changePasswordIntro}>
            <ChangePasswordForm onDone={() => setPasswordOpen(false)} />
          </Dialog>
        </NotificationsProvider>
      </RealtimeProvider>
    </DoctorProvider>
  );
}
