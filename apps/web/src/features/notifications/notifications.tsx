/**
 * Notifications du cabinet.
 *  - En direct : un patient réserve, confirme ou annule (application, lien d'email) → alerte, son,
 *    notification du système, quelle que soit la page ouverte. Réglables par chacun (mémorisé sur le poste).
 *  - Historique : la cloche affiche les non lues et la liste complète, page par page, comme un fil
 *    d'actualité. Lu / non lu est propre à chaque utilisateur (côté serveur).
 *
 * Qui est prévenu de quoi : règle unique `deriveNotification` (@cura/shared), la même que celle
 * qui enregistre l'historique côté API. Le cabinet n'est jamais prévenu de ses propres actions.
 */
import {
  deriveNotification,
  describeNotification,
  formatTimeAgo,
  localDate,
  type NotificationDto,
  type NotificationKindValue,
  type PatientDto,
  type RealtimeEnvelope,
} from '@cura/shared';
import { Bell, BellOff, CalendarCheck, CalendarPlus, CalendarX, CheckCheck, Settings, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { ErrorState, Spinner } from '@/components/ui/feedback';
import { useAppointmentTypeMap } from '@/features/appointments/api';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useApi } from '@/lib/api/provider';
import { cn } from '@/lib/cn';
import { useRealtimeEvents } from '@/lib/realtime';
import { useInvalidateNotifications, useMarkAllRead, useMarkRead, useNotificationHistory, useUnreadCount } from './api';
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
  kind: NotificationKindValue;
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
const DEFAULT_TZ = 'Africa/Casablanca';

/** Apparence et son de chaque sorte de notification : annulation, confirmation, nouveau rendez-vous. */
function look(kind: NotificationKindValue): { Icon: typeof CalendarPlus; tone: string; chime: ChimeKind } {
  if (kind.startsWith('cancelled')) return { Icon: CalendarX, tone: 'bg-warning-soft text-warning', chime: 'cancelled' };
  if (kind.startsWith('confirmed')) return { Icon: CalendarCheck, tone: 'bg-success-soft text-success', chime: 'booked' };
  return { Icon: CalendarPlus, tone: 'bg-primary-soft text-primary', chime: 'booked' };
}

const desktopSupported = () => typeof window !== 'undefined' && 'Notification' in window;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const api = useApi();
  const { doctor } = useDoctorContext();
  const types = useAppointmentTypeMap(doctor?.id ?? null);
  const invalidate = useInvalidateNotifications();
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
      // L'historique et le compteur se mettent à jour même si les alertes sont coupées.
      void invalidate();
      const derived = deriveNotification(event.type, event.data);
      if (!settings.enabled || !doctor || derived?.audience !== 'cabinet') return;
      // Livraison « au moins une fois » : un même événement peut arriver deux fois.
      if (seen.current.has(event.id)) return;
      seen.current.add(event.id);

      const tz = doctor.timezone;
      const service = types.get(event.data.appointmentTypeId)?.label;
      void api
        .get<PatientDto>(`/patients/${event.data.patientId}`)
        .then((p) => `${p.firstName} ${p.lastName}`)
        .catch(() => 'Un patient')
        .then((who) => {
          const text = describeNotification({ kind: derived.kind, startsAt: event.data.startsAt }, { who, tz, service });
          const toast: Toast = { id: event.id, kind: derived.kind, ...text, date: localDate(new Date(event.data.startsAt), tz) };
          setToasts((list) => [...list.slice(-4), toast]);
          setTimeout(() => setToasts((list) => list.filter((t) => t.id !== toast.id)), TOAST_MS);
          if (settings.sound) playChime(look(derived.kind).chime);
          // Notification du système seulement si l'onglet n'est pas affiché (sinon l'alerte suffit).
          if (settings.desktop && desktopSupported() && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            new Notification(toast.title, { body: toast.body, tag: toast.id });
          }
        });
    },
    [settings, doctor, types, api, invalidate],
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

function KindIcon({ kind, className }: { kind: NotificationKindValue; className?: string }) {
  const { Icon, tone } = look(kind);
  return (
    <span className={cn('rounded-full p-1.5', tone, className)}>
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

function Toaster() {
  const { toasts, dismiss } = useNotifications();
  return (
    <div
      aria-live="polite"
      aria-label="Alertes en direct"
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((t) => (
        <div key={t.id} role="status" className="pointer-events-auto rounded-lg border border-border bg-surface p-4 shadow-overlay">
          <div className="flex items-start gap-3">
            <KindIcon kind={t.kind} className="mt-0.5" />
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

/** « 99+ » au-delà (le serveur plafonne le décompte à 100). */
export const badgeText = (count: number) => (count > 99 ? '99+' : String(count));

/**
 * Cloche de l'en-tête : pastille des non lues, historique (plus récent d'abord, « Voir plus »),
 * « Tout marquer comme lu », et les réglages (alertes, son, notifications du système).
 */
export function NotificationsMenu() {
  const { settings } = useNotifications();
  const [open, setOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const count = useUnreadCount().data?.count ?? 0;
  const markAll = useMarkAllRead();

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setShowSettings(false);
      }}
    >
      <Popover.Trigger
        aria-label={count > 0 ? `Notifications, ${badgeText(count)} non lue${count > 1 ? 's' : ''}` : 'Notifications'}
        className="relative cursor-pointer rounded-md p-2 text-ink-muted hover:bg-surface-muted hover:text-ink"
      >
        {settings.enabled ? <Bell className="size-5" /> : <BellOff className="size-5" />}
        {count > 0 && (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-danger px-1 text-center text-[11px] leading-5 font-semibold text-white tabular-nums"
          >
            {badgeText(count)}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          aria-label="Centre de notifications"
          className="z-50 flex max-h-[min(36rem,calc(100vh-5rem))] w-96 flex-col rounded-lg border border-border bg-surface shadow-overlay"
        >
          <div className="flex items-center gap-1 border-b border-border px-4 py-3">
            <p className="mr-auto font-semibold">{showSettings ? 'Réglages des notifications' : 'Notifications'}</p>
            {!showSettings && (
              <Button size="sm" variant="ghost" disabled={count === 0 || markAll.isPending} onClick={() => markAll.mutate()}>
                <CheckCheck className="size-4" aria-hidden />
                Tout marquer comme lu
              </Button>
            )}
            <button
              type="button"
              aria-label={showSettings ? 'Retour aux notifications' : 'Réglages des notifications'}
              aria-pressed={showSettings}
              onClick={() => setShowSettings((s) => !s)}
              className="cursor-pointer rounded p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
            >
              <Settings className="size-4" />
            </button>
          </div>
          {showSettings ? <SettingsPanel /> : <History onNavigate={() => setOpen(false)} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function History({ onNavigate }: { onNavigate: () => void }) {
  const history = useNotificationHistory(true);
  const items = history.data?.pages.flatMap((p) => p.data) ?? [];

  if (history.isError) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  if (history.isPending) return <Spinner />;
  if (items.length === 0) {
    return <p className="px-4 py-10 text-center text-ink-muted">Aucune notification pour le moment.</p>;
  }
  return (
    <div className="overflow-y-auto">
      <ul aria-label="Historique des notifications" className="divide-y divide-border">
        {items.map((n) => (
          <NotificationItem key={n.id} n={n} onNavigate={onNavigate} />
        ))}
      </ul>
      {history.hasNextPage && (
        <div className="border-t border-border p-2">
          <Button
            variant="ghost"
            size="sm"
            className="w-full"
            loading={history.isFetchingNextPage}
            onClick={() => void history.fetchNextPage()}
          >
            Voir plus
          </Button>
        </div>
      )}
    </div>
  );
}

function NotificationItem({ n, onNavigate }: { n: NotificationDto; onNavigate: () => void }) {
  const { doctor } = useDoctorContext();
  const types = useAppointmentTypeMap(doctor?.id ?? null);
  const navigate = useNavigate();
  const markRead = useMarkRead();
  const tz = doctor?.timezone ?? DEFAULT_TZ;
  const service = n.appointmentTypeId ? types.get(n.appointmentTypeId)?.label : undefined;
  const { title, body } = describeNotification(n, { who: `${n.patient.firstName} ${n.patient.lastName}`, tz, service });

  const open = () => {
    if (!n.read) markRead.mutate(n.id);
    onNavigate();
    // Le rendez-vous dans l'agenda du jour ; à défaut, la fiche du patient.
    void navigate(n.startsAt ? `/agenda?jour=${localDate(new Date(n.startsAt), tz)}` : `/patients/${n.patient.id}`);
  };

  return (
    <li>
      <button
        type="button"
        onClick={open}
        className={cn(
          'flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left hover:bg-surface-muted',
          !n.read && 'bg-primary-soft/40',
        )}
      >
        <KindIcon kind={n.kind} className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className={cn('block', !n.read && 'font-semibold')}>{title}</span>
          <span className="block text-sm text-ink-muted">{body}</span>
          <span className={cn('mt-0.5 block text-xs', n.read ? 'text-ink-muted' : 'font-medium text-primary')}>
            {formatTimeAgo(n.createdAt, tz)}
          </span>
        </span>
        {!n.read && (
          <span className="mt-2 size-2.5 shrink-0 rounded-full bg-primary">
            <span className="sr-only">Non lue</span>
          </span>
        )}
      </button>
    </li>
  );
}

function SettingsPanel() {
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
    <div className="p-4">
      <p className="text-ink-muted">
        Alertes en direct quand un patient réserve, confirme ou annule. L’historique reste toujours disponible.
      </p>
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
    </div>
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
