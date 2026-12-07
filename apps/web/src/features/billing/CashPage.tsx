import {
  addDays,
  type CashDayDto,
  type DoctorDto,
  formatPrice,
  formatTime,
  type InvoiceDto,
  localDate,
  PAYMENT_METHODS,
} from '@cura/shared';
import { ChevronLeft, ChevronRight, ClipboardCheck, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { LoadMore } from '@/components/ui/load-more';
import { useCurrentUser } from '@/features/auth/session';
import { useDoctorContext } from '@/features/doctors/doctor-context';
import { useDebounced } from '@/features/patients/api';
import { useText } from '@/i18n';
import { cn } from '@/lib/cn';
import { useCashDay, useOutstanding } from './api';
import { ChargeDialog, type ChargeTarget } from './ChargeDialog';
import { InvoiceList } from './InvoiceList';
import { billingText } from './text';

/**
 * Caisse d'un médecin pour un jour. L'accueil y encaisse : recherche d'un patient, visites en
 * attente des actes du médecin, notes du jour (la plus récente en haut, réglées en vert), restes
 * des autres jours. Les totaux de la journée ne sont montrés qu'au médecin.
 */
export function CashPage() {
  const { doctor, isLoading } = useDoctorContext();
  const t = useText(billingText);
  if (isLoading) return <Spinner />;
  if (!doctor) return <EmptyState title={t.noDoctor} />;
  return <Cash doctor={doctor} />;
}

/** « amina » trouve « Amina Amrani », « amrani a » aussi ; un n° de note aussi. */
const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const matches = (q: string, person: { firstName: string; lastName: string }, extra = '') => {
  if (!q) return true;
  const hay = normalize(`${person.firstName} ${person.lastName} ${person.lastName} ${person.firstName} ${extra}`);
  return hay.includes(normalize(q));
};

function Cash({ doctor }: { doctor: DoctorDto }) {
  const t = useText(billingText);
  const isDoctor = useCurrentUser().role === 'doctor';
  const today = localDate(new Date(), doctor.timezone);
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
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

      <label className="relative block">
        <span className="sr-only">{t.search}</span>
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden />
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t.searchPlaceholder}
          aria-label={t.search}
          className="ps-9"
          autoComplete="off"
        />
      </label>

      {day.isPending ? (
        <Spinner />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : (
        <>
          {isDoctor && <Totals data={day.data} />}
          <ToBill data={day.data} doctor={doctor} q={q} />
          <DayNotes data={day.data} q={q} />
          <Outstanding doctor={doctor} q={q} exclude={day.data.invoices} />
          <Payments data={day.data} q={q} />
        </>
      )}
    </div>
  );
}

/** Chiffres de la journée : pour le médecin (l'accueil n'en a pas besoin pour encaisser). */
function Totals({ data }: { data: CashDayDto }) {
  const t = useText(billingText);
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
    </>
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

/** Visites dont le médecin n'a pas encore indiqué les actes ; masqué pour l'accueil quand il n'y en a pas. */
function ToBill({ data, doctor, q }: { data: CashDayDto; doctor: DoctorDto; q: string }) {
  const t = useText(billingText);
  const isDoctor = useCurrentUser().role === 'doctor';
  const [charging, setCharging] = useState<ChargeTarget | null>(null);
  const visits = data.toBill.filter((v) => matches(q, v.patient)).toReversed();
  if (!isDoctor && data.toBill.length === 0) return null;
  return (
    <Card>
      <CardHeader title={t.toBill} description={isDoctor ? t.toBillHintDoctor : t.toBillHint} />
      <CardBody>
        {data.toBill.length === 0 ? (
          <p className="text-ink-muted">{t.toBillEmpty}</p>
        ) : visits.length === 0 ? (
          <p className="text-ink-muted">{t.noMatch(q)}</p>
        ) : (
          <ul className="divide-y divide-border">
            {visits.map((v) => {
              const name = `${v.patient.firstName} ${v.patient.lastName}`;
              return (
                <li key={v.appointmentId} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="w-14 text-ink-muted tabular-nums">{formatTime(v.startsAt, data.timezone)}</span>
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
      <ChargeDialog target={charging} onClose={() => setCharging(null)} />
    </Card>
  );
}

/** Toutes les notes du jour, la plus récente en haut : réglées (vert) comme à encaisser (orange). */
function DayNotes({ data, q }: { data: CashDayDto; q: string }) {
  const t = useText(billingText);
  const notes = data.invoices.filter((i) => matches(q, i.patient, i.number));
  const live = data.invoices.filter((i) => i.status !== 'void');
  const paid = live.filter((i) => i.dueCents === 0).length;
  const due = live.length - paid;
  return (
    <Card>
      <CardHeader
        title={t.dayNotes}
        description={t.dayNotesHint}
        actions={live.length > 0 ? <span className="text-sm text-ink-muted">{t.dayCount(paid, due)}</span> : undefined}
      />
      <CardBody>
        {data.invoices.length === 0 ? (
          <p className="text-ink-muted">{t.dayNotesEmpty}</p>
        ) : notes.length === 0 ? (
          <p className="text-ink-muted">{t.noMatch(q)}</p>
        ) : (
          <InvoiceList invoices={notes} timezone={data.timezone} showPatient />
        )}
      </CardBody>
    </Card>
  );
}

/** Restes des autres jours (ceux du jour affiché sont déjà dans « Notes du jour »). */
function Outstanding({ doctor, q, exclude }: { doctor: DoctorDto; q: string; exclude: InvoiceDto[] }) {
  const t = useText(billingText);
  const list = useOutstanding(doctor.id, q);
  const shown = new Set(exclude.map((i) => i.id));
  const items = (list.data?.pages.flatMap((p) => p.data) ?? []).filter((i) => !shown.has(i.id));
  return (
    <Card>
      <CardHeader title={t.outstanding} description={t.outstandingHint} />
      <CardBody>
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 && !list.hasNextPage ? (
          <p className="text-ink-muted">{q ? t.noMatch(q) : t.outstandingEmpty}</p>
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

function Payments({ data, q }: { data: CashDayDto; q: string }) {
  const t = useText(billingText);
  const payments = data.payments.filter((p) => matches(q, p.patient, p.invoiceNumber)).toReversed();
  return (
    <Card>
      <CardHeader title={t.payments} />
      <CardBody>
        {data.payments.length === 0 ? (
          <p className="text-ink-muted">{t.paymentsEmpty}</p>
        ) : payments.length === 0 ? (
          <p className="text-ink-muted">{t.noMatch(q)}</p>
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
              {payments.map((p) => (
                <tr key={p.id} className={cn(p.cancelled && 'text-ink-muted line-through')}>
                  <td className="py-2 tabular-nums">{formatTime(p.paidAt, data.timezone)}</td>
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
  );
}
