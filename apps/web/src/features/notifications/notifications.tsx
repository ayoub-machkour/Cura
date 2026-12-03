/**
 * Notifications du cabinet : un patient réserve ou annule depuis l'application → le médecin et le
 * secrétariat sont prévenus (alerte, son, notification du système), quelle que soit la page ouverte.
 * Réglables par chacun (mémorisé sur le poste).
 *
 * Seules les actions faites PAR LES PATIENTS déclenchent une alerte : le secrétariat n'est pas
 * notifié de ce qu'il vient lui-même de saisir ou d'annuler.
 */
import { formatDayLong, formatTime, type PatientDto, type RealtimeEnvelope } from '@cura/shared';
import { Bell, BellOff, CalendarPlus, CalendarX, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useAppointmentTypeMap } from '@/features/appointments/api';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { useRealtimeEvents } from '@/lib/realtime';
import { type ChimeKind, playChime } from './chime';

export interface NotificationSettings {
  /** Alertes dans l'application. */
  enabled: boolean;
  /** Notifications du système (Windows, macOS) quand l'onglet n'est pas affiché. */
  desktop: boolean;
  /** Son discret à chaque alerte. */
  sound: boolean;
}

const DEFAULTS: NotificationSettings = { enabled: true, desktop: false, sound: true };
const storageKey = (userId: string) => `cura.notifications.${userId}`;

function readSettings(userId: string): NotificationSettings {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<NotificationSettings>) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}
function writeSettings(userId: string, s: NotificationSettings): void {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(s));
  } catch {
    // Stockage indisponible : le réglage vaut pour la session en cours.
  }
}

export interface Toast {
  id: string;
  kind: ChimeKind;
  title: string;
  body: string;
  date: string; // jour de l'agenda à ouvrir
}

interface Ctx {
  settings: NotificationSettings;
  update: (s: Partial<NotificationSettings>) => void;
  toasts: Toast[];
  dismiss: (id: string) => void;
}
const NotificationsContext = createContext<Ctx | null>(null);

const TOAST_MS = 15_000;
const TITLES: Record<ChimeKind, string> = {
  booked: 'Nouveau rendez-vous en ligne',
  cancelled: 'Rendez-vous annulé par le patient',
};

/** Événement à signaler au cabinet, ou null : seules les actions des patients sont signalées. */
function alertKind(event: RealtimeEnvelope): ChimeKind | null {
  if (event.type === 'appointment.booked' && event.data.source === 'mobile') return 'booked';
  if (event.type === 'appointment.cancelled' && event.data.cancelledBy === 'patient') return 'cancelled';
  return null;
}
const desktopSupported = () => typeof window !== 'undefined' && 'Notification' in window;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const api = useApi();
  const { doctor } = useDoctorContext();
  const types = useAppointmentTypeMap(doctor?.id ?? null);
  const [settings, setSettings] = useState(() => readSettings(user.id));
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seen = useRef(new Set<string>());

  const update = useCallback(
    (patch: Partial<NotificationSettings>) => {
      setSettings((current) => {
        const next = { ...current, ...patch };
        writeSettings(user.id, next);
        return next;
      });
    },
    [user.id],
  );
  const dismiss = useCallback((id: string) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const onEvent = useCallback(
    (event: RealtimeEnvelope) => {
      const kind = alertKind(event);
      if (!settings.enabled || !doctor || !kind) return;
      // Livraison « au moins une fois » : un même événement peut arriver deux fois.
      if (seen.current.has(event.id)) return;
      seen.current.add(event.id);

      const tz = doctor.timezone;
      const when = `${formatDayLong(event.data.startsAt, tz)} à ${formatTime(event.data.startsAt, tz)}`;
      const service = types.get(event.data.appointmentTypeId)?.label;
      void api
        .get<PatientDto>(`/patients/${event.data.patientId}`)
        .then((p) => `${p.firstName} ${p.lastName}`)
        .catch(() => 'Un patient')
        .then((who) => {
          const toast: Toast = {
            id: event.id,
            kind,
            title: TITLES[kind],
            body: [who, when, service].filter(Boolean).join(' · '),
            date: event.data.startsAt.slice(0, 10),
          };
          setToasts((list) => [...list.slice(-4), toast]);
          setTimeout(() => setToasts((list) => list.filter((t) => t.id !== toast.id)), TOAST_MS);
          if (settings.sound) playChime(kind);
          // Notification du système seulement si l'onglet n'est pas affiché (sinon l'alerte suffit).
          if (settings.desktop && desktopSupported() && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            new Notification(toast.title, { body: toast.body, tag: toast.id });
          }
        });
    },
    [settings, doctor, types, api],
  );
  useRealtimeEvents(doctor?.id, onEvent);

  const value = useMemo(() => ({ settings, update, toasts, dismiss }), [settings, update, toasts, dismiss]);
  return (
    <NotificationsContext.Provider value={value}>
      {children}
      <Toaster />
    </NotificationsContext.Provider>
  );
}

function useNotifications(): Ctx {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotifications doit être utilisé dans <NotificationsProvider>');
  return ctx;
}

function Toaster() {
  const { toasts, dismiss } = useNotifications();
  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((t) => (
        <div key={t.id} role="status" className="pointer-events-auto rounded-lg border border-border bg-surface p-4 shadow-overlay">
          <div className="flex items-start gap-3">
            {t.kind === 'cancelled' ? (
              <span className="mt-0.5 rounded-full bg-warning-soft p-1.5 text-warning">
                <CalendarX className="size-4" aria-hidden />
              </span>
            ) : (
              <span className="mt-0.5 rounded-full bg-primary-soft p-1.5 text-primary">
                <CalendarPlus className="size-4" aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t.title}</p>
              <p className="mt-0.5 text-ink-muted">{t.body}</p>
              <Link
                to={`/agenda?jour=${t.date}`}
                onClick={() => dismiss(t.id)}
                className="mt-2 inline-block font-medium text-primary hover:underline"
              >
                Voir dans l’agenda
              </Link>
            </div>
            <button
              type="button"
              aria-label="Fermer la notification"
              onClick={() => dismiss(t.id)}
              className="cursor-pointer rounded p-1 text-ink-muted hover:bg-surface-muted"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Cloche de l'en-tête : activer / désactiver les alertes et les notifications du système. */
export function NotificationsMenu() {
  const { settings, update } = useNotifications();
  const [denied, setDenied] = useState(() => desktopSupported() && Notification.permission === 'denied');

  const toggleDesktop = async (on: boolean) => {
    if (!on) return update({ desktop: false });
    if (!desktopSupported()) return;
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    setDenied(permission === 'denied');
    update({ desktop: permission === 'granted' });
  };

  useEffect(() => {
    if (settings.desktop && desktopSupported() && Notification.permission !== 'granted') update({ desktop: false });
  }, [settings.desktop, update]);

  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={settings.enabled ? 'Notifications activées' : 'Notifications désactivées'}
        className="cursor-pointer rounded-md p-2 text-ink-muted hover:bg-surface-muted hover:text-ink"
      >
        {settings.enabled ? <Bell className="size-5" /> : <BellOff className="size-5" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-80 rounded-lg border border-border bg-surface p-4 shadow-overlay">
          <p className="font-semibold">Notifications</p>
          <p className="mt-0.5 text-ink-muted">Quand un patient réserve ou annule depuis l’application.</p>
          <div className="mt-4 space-y-3">
            <Toggle label="Alertes dans l’application" checked={settings.enabled} onChange={(on) => update({ enabled: on })} />
            <Toggle
              label="Son"
              checked={settings.sound}
              disabled={!settings.enabled}
              onChange={(on) => {
                update({ sound: on });
                // Aperçu immédiat : on entend ce qu'on vient d'activer.
                if (on) playChime('booked');
              }}
            />
            <Toggle
              label="Notifications de Windows (onglet en arrière-plan)"
              checked={settings.desktop}
              disabled={!settings.enabled || !desktopSupported()}
              onChange={(on) => void toggleDesktop(on)}
            />
            {denied && (
              <p className="text-xs text-warning">
                Bloquées par le navigateur : autorisez-les dans les réglages du site (icône à gauche de l’adresse).
              </p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={cn('flex cursor-pointer items-center justify-between gap-3', disabled && 'cursor-not-allowed opacity-50')}>
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed',
          checked ? 'bg-primary' : 'bg-border-strong',
        )}
      >
        <span
          className={cn('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')}
        />
      </button>
    </label>
  );
}
