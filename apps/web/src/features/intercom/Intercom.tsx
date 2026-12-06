/**
 * Appel interne entre le médecin et le secrétariat : messages prédéfinis, en direct.
 *  - En-tête : « Appeler » ouvre la liste des messages (médecin : vers le secrétariat ;
 *    secrétariat : vers les médecins) et montre qui est en ligne.
 *  - Message reçu : alerte bien visible (son, notification du système si l'onglet est caché),
 *    avec des réponses en un clic. Rien n'est conservé.
 */
import {
  INTERCOM_CALLS,
  INTERCOM_REPLIES,
  INTERCOM_TEXT,
  type IntercomEvent,
  type IntercomMessage,
  type IntercomOnlineDto,
  type SendIntercomResponse,
  formatTime,
} from '@cura/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Megaphone, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useCallback, useState } from 'react';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { playChime } from '@/features/notifications/chime';
import { errorMessage } from '@/components/ui/feedback';
import { useApi } from '@/lib/api/provider';
import { useIntercomEvents } from '@/lib/realtime';
import { localized, useLocale, useText } from '@/i18n';

const text = localized(
  {
    button: 'Appeler',
    title: 'Appel interne',
    toDesk: 'Au secrétariat',
    toDoctors: 'Aux médecins',
    online: 'En ligne',
    nobody: 'Personne d’autre n’est connecté pour le moment.',
    sent: (n: number) => (n === 0 ? 'Personne n’est en ligne pour le recevoir.' : `Reçu par ${n} personne${n > 1 ? 's' : ''}.`),
    received: 'Appel interne',
    replied: 'Réponse envoyée.',
    dismiss: 'Fermer',
    region: 'Appels internes',
    reply: 'Répondre',
  },
  {
    button: 'عيّط',
    title: 'نداء داخلي',
    toDesk: 'للسكرتارية',
    toDoctors: 'للأطباء',
    online: 'متصلين',
    nobody: 'حتى واحد آخر ماكونيكطي دابا.',
    sent: (n) => (n === 0 ? 'حتى واحد ماكونيكطي باش يوصلو.' : `وصل لـ ${n}.`),
    received: 'نداء داخلي',
    replied: 'الجواب تصيفط.',
    dismiss: 'سد',
    region: 'النداءات الداخلية',
    reply: 'جاوب',
  },
);

/** Le stagiaire ne fait qu'observer : pas d'appel interne. */
const canCall = (role: string) => role === 'doctor' || role === 'secretary' || role === 'admin';

function useSend() {
  const api = useApi();
  return useMutation({
    mutationFn: (body: { message: IntercomMessage; to?: string; replyTo?: string }) =>
      api.post<SendIntercomResponse>('/team/intercom', body),
  });
}

export function IntercomButton() {
  const user = useCurrentUser();
  const api = useApi();
  const t = useText(text);
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const send = useSend();
  const online = useQuery({
    queryKey: ['team', 'online'],
    queryFn: ({ signal }) => api.get<IntercomOnlineDto>('/team/online', undefined, signal),
    enabled: open,
    staleTime: 0,
  });
  if (!canCall(user.role)) return null;
  const desk = user.role === 'secretary';
  const messages = desk ? INTERCOM_REPLIES : INTERCOM_CALLS;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) send.reset();
      }}
    >
      <Popover.Trigger className="flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-2 font-medium text-ink-muted hover:bg-surface-muted hover:text-ink">
        <Megaphone className="size-5" aria-hidden />
        {t.button}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          aria-label={t.title}
          className="z-50 w-80 rounded-lg border border-border bg-surface p-4 shadow-overlay"
        >
          <p className="font-semibold">{t.title}</p>
          <p className="mt-0.5 text-xs text-ink-muted">
            {t.online} : {online.data ? (online.data.people.length ? online.data.people.map((p) => p.name).join(', ') : t.nobody) : '…'}
          </p>
          <p className="mt-3 text-xs font-medium text-ink-muted uppercase">{desk ? t.toDoctors : t.toDesk}</p>
          <ul className="mt-1 space-y-1">
            {messages.map((m) => (
              <li key={m}>
                <button
                  type="button"
                  disabled={send.isPending}
                  onClick={() => send.mutate({ message: m })}
                  className="w-full cursor-pointer rounded-md border border-border px-3 py-2 text-start hover:bg-surface-muted disabled:opacity-60"
                >
                  {INTERCOM_TEXT[locale][m]}
                </button>
              </li>
            ))}
          </ul>
          {send.isSuccess && (
            <p role="status" className={send.data.delivered ? 'mt-3 text-sm text-success' : 'mt-3 text-sm text-warning'}>
              {t.sent(send.data.delivered)}
            </p>
          )}
          {send.isError && <p className="mt-3 text-sm text-danger">{errorMessage(send.error)}</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Réponses proposées à un appel reçu : la secrétaire confirme, le médecin accuse réception. */
const quickReplies = (role: string, received: IntercomMessage): IntercomMessage[] => {
  if (role === 'secretary') return ['coming', 'received', 'one_moment'];
  return (INTERCOM_CALLS as readonly string[]).includes(received) ? [] : ['received'];
};

const SHOW_MS = 120_000;

/** Appels reçus : restent affichés jusqu'à la réponse ou la fermeture (2 minutes au plus). */
export function IntercomAlerts() {
  const user = useCurrentUser();
  const t = useText(text);
  const locale = useLocale();
  const tz = useDoctorContext().doctor?.timezone ?? 'Africa/Casablanca';
  const send = useSend();
  const [alerts, setAlerts] = useState<IntercomEvent[]>([]);
  const [replied, setReplied] = useState<string | null>(null);
  const dismiss = useCallback((id: string) => setAlerts((list) => list.filter((a) => a.id !== id)), []);

  const onEvent = useCallback(
    (event: IntercomEvent) => {
      setAlerts((list) => (list.some((a) => a.id === event.id) ? list : [...list.slice(-2), event]));
      setTimeout(() => dismiss(event.id), SHOW_MS);
      playChime('intercom');
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
        new Notification(event.from.name, { body: INTERCOM_TEXT[locale][event.message], tag: event.id });
      }
    },
    [dismiss, locale],
  );
  useIntercomEvents(onEvent);

  if (alerts.length === 0 && !replied) return null;
  return (
    <div
      aria-live="assertive"
      aria-label={t.region}
      className="pointer-events-none fixed start-1/2 top-16 z-50 flex w-96 max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2 rtl:translate-x-1/2"
    >
      {alerts.map((a) => (
        <div
          key={a.id}
          role="alertdialog"
          aria-label={`${t.received} : ${a.from.name}`}
          className="pointer-events-auto rounded-lg border-2 border-primary bg-surface p-4 shadow-overlay"
        >
          <div className="flex items-start gap-3">
            <span className="rounded-full bg-primary-soft p-2 text-primary">
              <Megaphone className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-ink-muted">
                {a.from.name} · {formatTime(a.at, tz)}
              </p>
              <p className="mt-0.5 text-base font-semibold">{INTERCOM_TEXT[locale][a.message]}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {quickReplies(user.role, a.message).map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={send.isPending}
                    onClick={() =>
                      send.mutate(
                        { message: m, to: a.from.userId, replyTo: a.id },
                        {
                          onSuccess: () => {
                            dismiss(a.id);
                            setReplied(t.replied);
                            setTimeout(() => setReplied(null), 3000);
                          },
                        },
                      )
                    }
                    className="cursor-pointer rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-ink hover:bg-primary-hover disabled:opacity-60"
                  >
                    {INTERCOM_TEXT[locale][m]}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              aria-label={t.dismiss}
              onClick={() => dismiss(a.id)}
              className="cursor-pointer rounded p-1 text-ink-muted hover:bg-surface-muted"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      ))}
      {replied && (
        <p role="status" className="pointer-events-auto rounded-md bg-success-soft px-3 py-2 text-center text-sm text-success">
          {replied}
        </p>
      )}
    </div>
  );
}
