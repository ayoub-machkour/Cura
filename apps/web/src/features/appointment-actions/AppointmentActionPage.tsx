/**
 * Pages ouvertes depuis les emails de rappel, SANS compte (le jeton du lien est la seule preuve).
 *
 * Sécurité :
 *  - ouvrir le lien ne fait RIEN (lecture seule) : les antivirus de messagerie qui « cliquent »
 *    les liens ne peuvent ni confirmer ni annuler. L'action demande un clic sur le bouton (POST) ;
 *  - le jeton expire au début du RDV, ne vise qu'un RDV et qu'une action ; l'API limite le débit ;
 *  - la page n'affiche que le prénom du patient, le médecin, le soin et l'heure.
 * Langue : celle du destinataire, transmise dans le lien (`lang=ar`), sinon le français.
 */
import type { AppointmentActionPreview, AppointmentActionResult, Locale } from '@cura/shared';
import { formatDate, isLocale } from '@cura/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarCheck, CalendarX } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { errorMessage, Spinner } from '@/components/ui/feedback';
import { LogoMark } from '@/components/ui/logo';
import { LocaleProvider, useText } from '@/i18n';
import { useApi } from '@/lib/api/provider';
import { actionText } from './text';

function useLinkLocale(): Locale {
  const lang = useSearchParams()[0].get('lang');
  return isLocale(lang) ? lang : 'fr';
}

export function AppointmentActionPage() {
  return (
    <LocaleProvider locale={useLinkLocale()}>
      <Shell>
        <Action />
      </Shell>
    </LocaleProvider>
  );
}

/** « Gérer mes rendez-vous » des emails : la gestion se fait dans l'application patient. */
export function ManageAppointmentsPage() {
  return (
    <LocaleProvider locale={useLinkLocale()}>
      <Shell>
        <Manage />
      </Shell>
    </LocaleProvider>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md">
        <LogoMark className="mx-auto mb-6 size-12" />
        <Card className="p-6">{children}</Card>
      </div>
    </div>
  );
}

function Manage() {
  const t = useText(actionText);
  return (
    <>
      <h1 className="text-lg font-semibold">{t.manageTitle}</h1>
      <p className="mt-2 text-ink-muted">{t.manage}</p>
    </>
  );
}

function Action() {
  const t = useText(actionText);
  const api = useApi();
  const token = useSearchParams()[0].get('token') ?? '';
  const preview = useQuery({
    queryKey: ['appointment-action', token],
    queryFn: () => api.get<AppointmentActionPreview>('/appointment-actions', { token }),
    enabled: token !== '',
    retry: false,
    staleTime: Infinity,
  });
  const apply = useMutation({
    mutationFn: () => api.post<AppointmentActionResult>('/appointment-actions', { token }),
  });

  if (token === '') return <Alert tone="warning">{t.noToken}</Alert>;
  if (preview.isPending) return <Spinner />;
  if (preview.isError) return <Alert tone="danger">{errorMessage(preview.error)}</Alert>;

  const { action, appointment: a } = preview.data;
  const isConfirm = action === 'confirm';
  const done = apply.data;
  const blocked = preview.data.canApply ? null : reasonText(t.reasons, preview.data);

  return (
    <>
      <div className="flex items-center gap-3">
        {isConfirm ? (
          <CalendarCheck className="size-6 text-primary" aria-hidden />
        ) : (
          <CalendarX className="size-6 text-danger" aria-hidden />
        )}
        <h1 className="text-lg font-semibold">{isConfirm ? t.confirmTitle : t.cancelTitle}</h1>
      </div>

      <dl className="mt-5 space-y-3">
        <Item label={t.when}>
          <span className="first-letter:uppercase">
            {formatDate(a.startsAt, a.timezone, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}
          </span>
        </Item>
        <Item label={t.service}>
          {a.serviceLabel} · {t.with(a.doctorName)}
        </Item>
        <Item label={t.patient}>{a.patientFirstName}</Item>
      </dl>

      <div className="mt-6 space-y-3">
        {done ? (
          <Alert tone="success">
            {done.alreadyDone ? (isConfirm ? t.alreadyConfirmed : t.alreadyCancelled) : isConfirm ? t.confirmed : t.cancelled}
          </Alert>
        ) : blocked ? (
          <Alert tone="info">{blocked}</Alert>
        ) : (
          <>
            {!isConfirm && <p className="text-sm text-ink-muted">{t.cancelWarning}</p>}
            {apply.isError && <Alert tone="danger">{errorMessage(apply.error)}</Alert>}
            <Button className="w-full" variant={isConfirm ? 'primary' : 'danger'} loading={apply.isPending} onClick={() => apply.mutate()}>
              {isConfirm ? t.confirm : t.cancel}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/** Raison dans la langue de la page (mêmes règles que l'API, qui renvoie la sienne en français). */
function reasonText(r: (typeof actionText)['fr']['reasons'], p: AppointmentActionPreview): string {
  const { status, startsAt } = p.appointment;
  if (p.action === 'confirm' && status === 'confirmed') return r.alreadyConfirmed;
  if (p.action === 'cancel' && status === 'cancelled') return r.alreadyCancelled;
  if (status === 'cancelled') return r.cancelled;
  if (status !== 'scheduled' && status !== 'confirmed') return r.locked;
  if (new Date(startsAt) <= new Date()) return r.past;
  return p.reason ?? r.locked;
}
