import { addDays, type CashDayDto, type DoctorDto, formatPrice, formatTime, localDate, PAYMENT_METHODS } from '@cura/shared';
import { ChevronLeft, ChevronRight, ClipboardCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { LoadMore } from '@/components/ui/load-more';
import { Badge } from '@/components/ui/badge';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useText } from '@/i18n';
import { cn } from '@/lib/cn';
import { useCashDay, useOutstanding } from './api';
import { ChargeDialog, type ChargeTarget } from './ChargeDialog';
import { InvoiceList } from './InvoiceList';
import { billingText } from './text';

/**
 * Caisse d'un médecin pour un jour : ce qui a été encaissé (par moyen de paiement), les visites
 * qui restent à encaisser, les paiements reçus, et tous les restes à payer.
 */
export function CashPage() {
  const { doctor, isLoading } = useDoctorContext();
  const t = useText(billingText);
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title={t.noDoctor} />;
  return <Cash doctor={doctor} />;
}

function Cash({ doctor }: { doctor: DoctorDto }) {
  const t = useText(billingText);
  const today = localDate(new Date(), doctor.timezone);
  const [date, setDate] = useState(today);
  const day = useCashDay(doctor.id, date);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t.title}</h1>
          <p className="text-ink-muted">{t.intro}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setDate(addDays(date, -1))} aria-label={t.previousDay}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <label className="flex items-center gap-2">
            <span className="sr-only">{t.day}</span>
            <Input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
          </label>
          <Button variant="secondary" size="sm" onClick={() => setDate(addDays(date, 1))} disabled={date >= today} aria-label={t.nextDay}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          {date !== today && (
            <Button variant="ghost" size="sm" onClick={() => setDate(today)}>
              {t.today}
            </Button>
          )}
        </div>
      </div>

      {day.isPending ? (
        <Spinner />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : (
        <Day data={day.data} doctor={doctor} outstanding={<Outstanding doctor={doctor} />} />
      )}
      {!day.isSuccess && <Outstanding doctor={doctor} />}
    </div>
  );
}

function Tile({ label, value, hint, strong }: { label: string; value: string; hint: string; strong?: boolean }) {
  return (
    <div className={cn('rounded-lg border border-border bg-surface p-4', strong && 'border-primary')}>
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-ink-muted">{hint}</p>
    </div>
  );
}

function Day({ data, doctor, outstanding }: { data: CashDayDto; doctor: DoctorDto; outstanding: ReactNode }) {
  const t = useText(billingText);
  const isDoctor = useCurrentUser().role === 'doctor';
  const tz = data.timezone;
  const [charging, setCharging] = useState<ChargeTarget | null>(null);
  return (
    <>
      <section aria-label={t.collected} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label={t.collected} value={formatPrice(data.collected.totalCents)} hint={t.collectedHint(data.collected.count)} strong />
        <Tile label={t.billed} value={formatPrice(data.billed.totalCents)} hint={t.billedHint(data.billed.count)} />
        <Tile label={t.dueOfDay} value={formatPrice(data.billed.dueCents)} hint={t.dueOfDayHint} />
        <Tile label={t.free} value={String(data.billed.free)} hint={t.freeHint} />
      </section>
      <p className="text-sm text-ink-muted">
        {t.byMethod} : {PAYMENT_METHODS.map((m) => `${t.methods[m]} ${formatPrice(data.collected.byMethod[m] ?? 0)}`).join(' · ')}
      </p>

      {/* L'accueil encaisse d'abord ce que le médecin a déclaré. */}
      {outstanding}

      <Card>
        <CardHeader title={t.toBill} description={isDoctor ? t.toBillHintDoctor : t.toBillHint} />
        <CardBody>
          {data.toBill.length === 0 ? (
            <p className="text-ink-muted">{t.toBillEmpty}</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.toBill.map((v) => {
                const name = `${v.patient.firstName} ${v.patient.lastName}`;
                return (
                  <li key={v.appointmentId} className="flex flex-wrap items-center gap-3 py-2">
                    <span className="w-14 tabular-nums text-ink-muted">{formatTime(v.startsAt, tz)}</span>
                    <div className="min-w-0 flex-1">
                      <Link to={`/patients/${v.patient.id}`} className="font-medium hover:underline">
                        {name}
                      </Link>
                      <p className="text-sm text-ink-muted">
                        {v.typeLabel} · {formatPrice(v.priceCents)} · {t.status[v.status]}
                      </p>
                    </div>
                    {!isDoctor ? (
                      <Badge tone="warning">{t.waitingDoctor}</Badge>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() =>
                          setCharging({
                            patientId: v.patient.id,
                            patientName: name,
                            doctorId: doctor.id,
                            visit: {
                              appointmentId: v.appointmentId,
                              appointmentTypeId: v.appointmentTypeId,
                              typeLabel: v.typeLabel,
                              priceCents: v.priceCents,
                            },
                          })
                        }
                        aria-label={t.declareOf(name)}
                      >
                        <ClipboardCheck className="size-3.5" aria-hidden />
                        {t.declare}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t.payments} />
        <CardBody>
          {data.payments.length === 0 ? (
            <p className="text-ink-muted">{t.paymentsEmpty}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-start text-ink-muted">
                <tr>
                  <th className="py-1 text-start font-normal">{t.colTime}</th>
                  <th className="py-1 text-start font-normal">{t.colPatient}</th>
                  <th className="py-1 text-start font-normal">{t.method}</th>
                  <th className="py-1 text-end font-normal">{t.amount}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.payments.map((p) => (
                  <tr key={p.id} className={cn(p.cancelled && 'text-ink-muted line-through')}>
                    <td className="py-2 tabular-nums">{formatTime(p.paidAt, tz)}</td>
                    <td className="py-2">
                      <Link to={`/patients/${p.patient.id}`} className="hover:underline">
                        {p.patient.firstName} {p.patient.lastName}
                      </Link>{' '}
                      <span className="text-ink-muted">· {t.note(p.invoiceNumber)}</span>
                      {p.receivedBy && <span className="text-ink-muted"> · {t.receivedBy(p.receivedBy)}</span>}
                    </td>
                    <td className="py-2">{t.methods[p.method]}</td>
                    <td className="py-2 text-end tabular-nums">{formatPrice(p.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardBody>
      </Card>
      <ChargeDialog target={charging} onClose={() => setCharging(null)} />
    </>
  );
}

function Outstanding({ doctor }: { doctor: DoctorDto }) {
  const t = useText(billingText);
  const list = useOutstanding(doctor.id);
  const items = list.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card>
      <CardHeader title={t.outstanding} description={t.outstandingHint} />
      <CardBody>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <p className="text-ink-muted">{t.outstandingEmpty}</p>
        ) : (
          <>
            <InvoiceList invoices={items} timezone={doctor.timezone} showPatient />
            <LoadMore hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onLoad={() => void list.fetchNextPage()} />
          </>
        )}
      </CardBody>
    </Card>
  );
}
