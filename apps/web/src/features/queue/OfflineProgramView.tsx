import { formatDayLong, formatTime } from '@cura/shared';
import { WifiOff } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { STATUS } from '@/features/appointments/status';
import { appointmentText } from '@/features/appointments/text';
import { useText } from '@/i18n';
import type { OfflineProgram } from '@/lib/offline-program';
import { queueText } from './text';

/**
 * Page affichée quand l'application s'ouvre SANS connexion (poste redémarré pendant une coupure) :
 * le dernier programme du jour enregistré sur ce poste, en lecture seule.
 */
export function OfflineProgramView({ program, onRetry }: { program: OfflineProgram; onRetry: () => void }) {
  const t = useText(queueText);
  const ta = useText(appointmentText);
  const tz = program.timezone;
  const now = new Date();
  const free = program.free.filter((s) => new Date(s.endsAt) > now);
  const rows = [
    ...program.expected.map((e) => ({ at: e.startsAt, key: e.appointmentId, entry: e })),
    ...free.map((s) => ({ at: s.startsAt, key: s.id, entry: null })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const name = (e: { patientFirstName: string; patientLastName: string }) => `${e.patientFirstName} ${e.patientLastName}`;

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{t.offlinePageTitle(program.doctorName)}</h1>
          <p className="mt-0.5 text-ink-muted first-letter:uppercase">{formatDayLong(program.savedAt, tz)}</p>
        </div>
        <Button variant="secondary" onClick={onRetry}>
          {t.retry}
        </Button>
      </div>
      <Alert tone="warning" title={t.offlineTitle}>
        <span className="flex items-start gap-2">
          <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t.offlineSaved(formatTime(program.savedAt, tz))} {t.offlinePageHint}
        </span>
      </Alert>

      <Card>
        <CardHeader title={t.inConsultation} />
        <p className="px-5 py-4">
          {program.inConsultation ? name(program.inConsultation) : <span className="text-ink-muted">{t.nobody}</span>}
        </p>
      </Card>

      <Card>
        <CardHeader title={t.waitingRoom(program.waiting.length)} description={t.callOrder} />
        {program.waiting.length === 0 ? (
          <p className="px-5 py-4 text-ink-muted">{t.emptyWaiting}</p>
        ) : (
          <ol aria-label={t.waitingRoomLabel} className="divide-y divide-border">
            {program.waiting.map((e) => (
              <li key={e.appointmentId} className="flex items-center gap-3 px-5 py-2">
                <span className="w-8 text-center font-semibold text-primary">{e.position}</span>
                <span className="font-medium">{name(e)}</span>
                <span className="text-xs text-ink-muted">
                  {[e.isWalkIn ? t.walkInShort : t.appointmentAt(formatTime(e.startsAt, tz)), program.cares[e.appointmentTypeId]]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <Card>
        <CardHeader title={t.program(program.expected.length, free.length)} />
        <ul aria-label={t.expectedLabel} className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.key} className={`flex items-center gap-3 px-5 py-2 ${r.entry ? '' : 'bg-surface-muted/40'}`}>
              <span className="w-12 shrink-0 text-center tabular-nums">{formatTime(r.at, tz)}</span>
              {r.entry ? (
                <>
                  <span className="font-medium">{name(r.entry)}</span>
                  <Badge tone={STATUS[r.entry.status].tone}>{ta.status[r.entry.status]}</Badge>
                  <span className="text-xs text-ink-muted">{program.cares[r.entry.appointmentTypeId]}</span>
                </>
              ) : (
                <span className="text-sm text-ink-muted">{t.free}</span>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </main>
  );
}
