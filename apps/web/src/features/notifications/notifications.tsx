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
  type DocumentAddedEvent,
  type FamilyMemberAddedEvent,
  chargeSummary,
  type NoticeEvent,
  labelsFor,
  formatTimeAgo,
  localDate,
  type NotificationDto,
  type NotificationKindValue,
  type PatientDto,
  type RealtimeEnvelope,
  unreadBadge,
} from '@cura/shared';
import {
  Banknote,
  Bell,
  BellOff,
  CalendarCheck,
  CalendarPlus,
  CalendarX,
  CheckCheck,
  CircleCheck,
  FileText,
  Settings,
  Stethoscope,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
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
import { useDocumentEvents, useFamilyEvents, useNoticeEvents, useRealtimeEvents } from '@/lib/realtime';
import { useQueryClient } from '@tanstack/react-query';
import { keys } from '@/lib/query-keys';
import { useInvalidateNotifications, useMarkAllRead, useMarkRead, useNotificationHistory, useUnreadCount } from './api';
import { type ChimeKind, playChime } from './chime';
import { getLocale, textNow, useLocale, useText } from '@/i18n';
import { isOwnAction, teamNotice, type TeamNoticeKind } from './team';
import { notificationText } from './text';

export interface NotificationSettings {
  /** Alertes dans l'application. */
  enabled: boolean;
  /** Notifications du système (Windows, macOS) quand l'onglet n'est pas affiché. */
  desktop: boolean;
  /** Son discret à chaque alerte. */
  sound: boolean;
  /** Suivi de l'équipe : arrivées (médecin), patient appelé et consultation terminée (accueil). */
  team: boolean;
}

const DEFAULTS: NotificationSettings = { enabled: true, desktop: false, sound: true, team: true };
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

type ToastKind = NotificationKindValue | TeamNoticeKind;

export interface Toast {
  id: string;
  kind: ToastKind;
  title: string;
  body: string;
  /** Page à ouvrir : l'agenda du jour concerné, ou la file d'attente pour le suivi d'équipe. */
  link: { to: string; label: string };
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

const TEAM_LOOK: Record<TeamNoticeKind, { Icon: typeof CalendarPlus; tone: string; chime: ChimeKind }> = {
  arrived: { Icon: UserCheck, tone: 'bg-primary-soft text-primary', chime: 'team' },
  called: { Icon: Stethoscope, tone: 'bg-info-soft text-info', chime: 'team' },
  finished: { Icon: CircleCheck, tone: 'bg-success-soft text-success', chime: 'team' },
};
const isTeamKind = (kind: ToastKind): kind is TeamNoticeKind => kind in TEAM_LOOK;

/** Apparence et son de chaque sorte de notification : annulation, confirmation, nouveau rendez-vous, équipe. */
function look(kind: ToastKind): { Icon: typeof CalendarPlus; tone: string; chime: ChimeKind } {
  if (isTeamKind(kind)) return TEAM_LOOK[kind];
  if (kind === 'family_member_added') return { Icon: Users, tone: 'bg-primary-soft text-primary', chime: 'booked' };
  if (kind === 'acts_declared') return { Icon: Banknote, tone: 'bg-success-soft text-success', chime: 'booked' };
  if (kind.startsWith('document')) return { Icon: FileText, tone: 'bg-info-soft text-info', chime: 'booked' };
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
      if (!settings.enabled || !doctor) return;
      const derived = deriveNotification(event.type, event.data);
      const team = settings.team && derived?.audience !== 'cabinet' ? teamNotice(user.role, event.type, event.data) : null;
      if (derived?.audience !== 'cabinet' && !team) return;
      // Livraison « au moins une fois » : un même événement peut arriver deux fois.
      if (seen.current.has(event.id)) return;
      seen.current.add(event.id);

      const tz = doctor.timezone;
      const service = types.get(event.data.appointmentTypeId)?.label;
      void api
        .get<PatientDto>(`/patients/${event.data.patientId}`)
        .then((p) => `${p.firstName} ${p.lastName}`)
        .catch(() => textNow(notificationText).somePatient)
        .then((who) => {
          const t = textNow(notificationText);
          let toast: Toast;
          if (team) {
            // Vérifié après le chargement du nom : la réponse de sa propre action est arrivée entre-temps.
            if (isOwnAction(event.data.id, event.data.status)) return;
            toast = { id: event.id, kind: team, ...t.team[team](who, service), link: { to: '/file', label: t.seeQueue } };
          } else {
            const kind = derived!.kind;
            const text = describeNotification({ kind, startsAt: event.data.startsAt }, { who, tz, service });
            const date = localDate(new Date(event.data.startsAt), tz);
            toast = { id: event.id, kind, ...text, link: { to: `/agenda?jour=${date}`, label: t.seeInAgenda } };
          }
          setToasts((list) => [...list.slice(-4), toast]);
          setTimeout(() => setToasts((list) => list.filter((t) => t.id !== toast.id)), TOAST_MS);
          if (settings.sound) playChime(look(toast.kind).chime);
          // Notification du système seulement si l'onglet n'est pas affiché (sinon l'alerte suffit).
          if (settings.desktop && desktopSupported() && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            new Notification(toast.title, { body: toast.body, tag: toast.id });
          }
        });
    },
    [settings, doctor, types, api, invalidate, user.role],
  );
  useRealtimeEvents(doctor?.id, onEvent);

  // Alerte d'un dossier patient (document, proche ajouté) : nom du patient, lien vers sa fiche.
  const alertForPatient = useCallback(
    (id: string, patientId: string, kind: NotificationKindValue, category?: string, linkTo?: { to: string; label: string }) => {
      void invalidate();
      if (!settings.enabled || seen.current.has(id)) return;
      seen.current.add(id);
      void api
        .get<PatientDto>(`/patients/${patientId}`)
        .then((p) => `${p.firstName} ${p.lastName}`)
        .catch(() => textNow(notificationText).somePatient)
        .then((who) => {
          const text = describeNotification({ kind, startsAt: null }, { who, tz: doctor?.timezone ?? DEFAULT_TZ, category });
          const link = linkTo ?? { to: `/patients/${patientId}`, label: textNow(notificationText).seePatient };
          const toast: Toast = { id, kind, ...text, link };
          setToasts((list) => [...list.slice(-4), toast]);
          setTimeout(() => setToasts((list) => list.filter((t) => t.id !== toast.id)), TOAST_MS);
          if (settings.sound) playChime(look(kind).chime);
          if (settings.desktop && desktopSupported() && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            new Notification(toast.title, { body: toast.body, tag: toast.id });
          }
        });
    },
    [settings, api, invalidate, doctor?.timezone],
  );

  // Document ajouté par un patient (le serveur ne l'envoie qu'aux soignants).
  const onDocument = useCallback(
    (event: DocumentAddedEvent) =>
      alertForPatient(
        event.id,
        event.data.patientId,
        'document_added_by_patient',
        labelsFor(getLocale()).documentCategory[event.data.category],
      ),
    [alertForPatient],
  );
  useDocumentEvents(onDocument);

  // Proche ajouté par un patient depuis l'application : l'accueil vérifie l'identité ou un doublon.
  const onFamily = useCallback(
    (event: FamilyMemberAddedEvent) => alertForPatient(event.id, event.data.patientId, 'family_member_added'),
    [alertForPatient],
  );
  useFamilyEvents(onFamily);

  // Le médecin a indiqué les actes d'une visite : l'accueil est prévenu, sa caisse se met à jour.
  const qc = useQueryClient();
  const onNotice = useCallback(
    (event: NoticeEvent) => {
      if (event.data.audience !== 'cabinet') return;
      void qc.invalidateQueries({ queryKey: keys.billing });
      void qc.invalidateQueries({ queryKey: keys.invoices(event.data.patientId) });
      if (event.data.kind !== 'acts_declared' || user.role !== 'secretary' || event.data.actorId === user.id) return void invalidate();
      alertForPatient(event.id, event.data.patientId, 'acts_declared', undefined, {
        to: '/caisse',
        label: textNow(notificationText).openCash,
      });
    },
    [qc, user.role, user.id, invalidate, alertForPatient],
  );
  useNoticeEvents(onNotice);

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

function KindIcon({ kind, className }: { kind: ToastKind; className?: string }) {
  const { Icon, tone } = look(kind);
  return (
    <span className={cn('rounded-full p-1.5', tone, className)}>
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

function Toaster() {
  const { toasts, dismiss } = useNotifications();
  const t = useText(notificationText);
  return (
    <div
      aria-live="polite"
      aria-label={t.live}
      className="pointer-events-none fixed end-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div key={toast.id} role="status" className="pointer-events-auto rounded-lg border border-border bg-surface p-4 shadow-overlay">
          <div className="flex items-start gap-3">
            <KindIcon kind={toast.kind} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{toast.title}</p>
              <p className="mt-0.5 text-ink-muted">{toast.body}</p>
              <Link
                to={toast.link.to}
                onClick={() => dismiss(toast.id)}
                className="mt-2 inline-block font-medium text-primary hover:underline"
              >
                {toast.link.label}
              </Link>
            </div>
            <button
              type="button"
              aria-label={t.dismiss}
              onClick={() => dismiss(toast.id)}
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
  const t = useText(notificationText);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setShowSettings(false);
      }}
    >
      <Popover.Trigger
        aria-label={t.bell(count, unreadBadge(count))}
        className="relative cursor-pointer rounded-md p-2 text-ink-muted hover:bg-surface-muted hover:text-ink"
      >
        {settings.enabled ? <Bell className="size-5" /> : <BellOff className="size-5" />}
        {count > 0 && (
          <span
            aria-hidden
            className="absolute -end-0.5 -top-0.5 min-w-5 rounded-full bg-danger px-1 text-center text-[11px] leading-5 font-semibold text-danger-ink tabular-nums"
          >
            {unreadBadge(count)}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          aria-label={t.center}
          className="z-50 flex max-h-[min(36rem,calc(100vh-5rem))] w-96 flex-col rounded-lg border border-border bg-surface shadow-overlay"
        >
          <div className="flex items-center gap-1 border-b border-border px-4 py-3">
            <p className="me-auto font-semibold">{showSettings ? t.settings : t.title}</p>
            {!showSettings && (
              <Button size="sm" variant="ghost" disabled={count === 0 || markAll.isPending} onClick={() => markAll.mutate()}>
                <CheckCheck className="size-4" aria-hidden />
                {t.markAll}
              </Button>
            )}
            <button
              type="button"
              aria-label={showSettings ? t.back : t.settings}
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
  const t = useText(notificationText);
  const items = history.data?.pages.flatMap((p) => p.data) ?? [];

  if (history.isError) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  if (history.isPending) return <Spinner />;
  if (items.length === 0) {
    return <p className="px-4 py-10 text-center text-ink-muted">{t.none}</p>;
  }
  return (
    <div className="overflow-y-auto">
      <ul aria-label={t.history} className="divide-y divide-border">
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
            {t.more}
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
  const t = useText(notificationText);
  const tz = doctor?.timezone ?? DEFAULT_TZ;
  const locale = useLocale();
  const service = n.appointmentTypeId ? types.get(n.appointmentTypeId)?.label : undefined;
  const category = n.document ? labelsFor(locale).documentCategory[n.document.category] : undefined;
  const charge = n.charge ? chargeSummary(n.charge) : undefined;
  const { title, body } = describeNotification(n, { who: `${n.patient.firstName} ${n.patient.lastName}`, tz, service, category, charge });

  const open = () => {
    if (!n.read) markRead.mutate(n.id);
    onNavigate();
    // Le rendez-vous dans l'agenda du jour ; à défaut, la fiche du patient.
    // Actes déclarés : la caisse, où l'accueil encaisse.
    void navigate(n.charge ? '/caisse' : n.startsAt ? `/agenda?jour=${localDate(new Date(n.startsAt), tz)}` : `/patients/${n.patient.id}`);
  };

  return (
    <li>
      <button
        type="button"
        onClick={open}
        className={cn(
          'flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-start hover:bg-surface-muted',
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
            <span className="sr-only">{t.unread}</span>
          </span>
        )}
      </button>
    </li>
  );
}

function SettingsPanel() {
  const { settings, update } = useNotifications();
  const t = useText(notificationText);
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
      <p className="text-ink-muted">{t.intro}</p>
      <div className="mt-4 space-y-3">
        <Toggle label={t.inApp} checked={settings.enabled} onChange={(on) => update({ enabled: on })} />
        <Toggle
          label={t.sound}
          checked={settings.sound}
          disabled={!settings.enabled}
          onChange={(on) => {
            update({ sound: on });
            // Aperçu immédiat : on entend ce qu'on vient d'activer.
            if (on) playChime('booked');
          }}
        />
        <Toggle label={t.teamSetting} checked={settings.team} disabled={!settings.enabled} onChange={(on) => update({ team: on })} />
        <Toggle
          label={t.desktop}
          checked={settings.desktop}
          disabled={!settings.enabled || !desktopSupported()}
          onChange={(on) => void toggleDesktop(on)}
        />
        {denied && <p className="text-xs text-warning">{t.blocked}</p>}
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
          className={cn(
            'absolute start-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-5 rtl:-translate-x-5',
          )}
        />
      </button>
    </label>
  );
}
