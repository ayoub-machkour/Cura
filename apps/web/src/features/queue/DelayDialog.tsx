/**
 * « Prévenir d'un retard » : la secrétaire (ou le médecin) choisit une durée, et les patients du jour
 * encore attendus reçoivent leur nouvelle heure de passage et un merci pour leur patience. Ceux qui n'ont pas l'application sont
 * listés, avec leur numéro, pour être appelés. La dernière annonce du jour reste affichée sur la file.
 */
import { DELAY_CHOICES, type DelayAnnouncementDto, type DoctorDto, formatTime, type TodayDelayDto } from '@cura/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { errorMessage } from '@/components/ui/feedback';
import { PhoneNumber } from '@/components/ui/phone';
import { doctorName } from '@/features/doctors/doctor-context';
import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { useApi } from '@/lib/api/provider';
import { keys } from '@/lib/query-keys';
import { queueText } from './text';

export const delayKey = (doctorId: string) => [...keys.doctor(doctorId), 'delay'] as const;

export function useTodayDelay(doctorId: string) {
  const api = useApi();
  return useQuery({
    queryKey: delayKey(doctorId),
    queryFn: ({ signal }) => api.get<TodayDelayDto>(`/doctors/${doctorId}/delay-announcements/today`, undefined, signal),
    select: (r) => r.last,
    // Annoncé ou retiré depuis un autre poste : visible ici en moins d'une minute.
    refetchInterval: 60_000,
  });
}

/** Heure de passage prévue avec le retard annoncé (même calcul que le message envoyé aux patients). */
export function expectedWithDelay(startsAt: string, delay: { minutes: number; sentAt: string }): Date {
  return new Date(Math.max(Date.parse(startsAt), Date.parse(delay.sentAt)) + delay.minutes * 60_000);
}

/** Le retard est rattrapé : l'annonce disparaît de la file sur tous les postes. */
export function useEndDelay(doctorId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<void>(`/doctors/${doctorId}/delay-announcements/end`),
    onSuccess: () => qc.invalidateQueries({ queryKey: delayKey(doctorId) }),
  });
}

export function DelayDialog({ doctor, open, onOpenChange }: { doctor: DoctorDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useText(queueText);
  const tc = useText(commonText);
  const api = useApi();
  const qc = useQueryClient();
  const [minutes, setMinutes] = useState<number>(30);
  const announce = useMutation({
    mutationFn: (m: number) => api.post<DelayAnnouncementDto>(`/doctors/${doctor.id}/delay-announcements`, { minutes: m }),
    onSuccess: () => qc.invalidateQueries({ queryKey: delayKey(doctor.id) }),
  });
  const close = (o: boolean) => {
    if (!o) announce.reset();
    onOpenChange(o);
  };
  const result = announce.data;
  const tz = doctor.timezone;

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t.delayTitle}
      description={result ? undefined : t.delayDescription(doctorName(doctor))}
      footer={
        result ? (
          <Button onClick={() => close(false)}>{tc.close}</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              {tc.cancel}
            </Button>
            <Button loading={announce.isPending} onClick={() => announce.mutate(minutes)}>
              {t.delaySend(t.delayMinutes(minutes))}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <Alert tone="success" title={t.delayDone(result.notified)} />
          {result.toCall.length === 0 ? (
            <p className="text-sm text-ink-muted">{t.delayNobodyToCall}</p>
          ) : (
            <div className="space-y-2">
              <p className="font-medium">{t.delayToCall(result.toCall.length)}</p>
              <ul className="divide-y divide-border rounded-md border border-border" aria-label={t.delayToCallLabel}>
                {result.toCall.map((p) => (
                  <li key={`${p.firstName}-${p.lastName}-${p.startsAt}`} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1 font-medium">
                      {p.firstName} {p.lastName}
                    </span>
                    <span className="text-sm text-ink-muted tabular-nums">
                      {t.shiftedTo(formatTime(p.startsAt, tz), formatTime(p.expectedAt, tz))}
                    </span>
                    {p.phone ? (
                      <a href={`tel:${p.phone}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary underline">
                        <Phone className="size-3.5" aria-hidden />
                        <PhoneNumber value={p.phone} />
                      </a>
                    ) : (
                      <span className="text-sm text-ink-muted">{t.noPhone}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="font-medium">{t.delayHowLong}</p>
          <div role="radiogroup" aria-label={t.delayHowLong} className="flex flex-wrap gap-2">
            {DELAY_CHOICES.map((m) => (
              <Button
                key={m}
                role="radio"
                aria-checked={m === minutes}
                variant={m === minutes ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setMinutes(m)}
              >
                {t.delayMinutes(m)}
              </Button>
            ))}
          </div>
          {announce.isError && (
            <Alert tone="danger" title={tc.actionFailed}>
              {errorMessage(announce.error)}
            </Alert>
          )}
        </div>
      )}
    </Dialog>
  );
}
