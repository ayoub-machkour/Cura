import type { DoctorDto, SlotDto } from '@cura/shared';
import { addDays, formatDayLong, formatTime } from '@cura/shared';
import { CalendarX } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, Spinner } from '@/components/ui/feedback';
import { Select } from '@/components/ui/input';
import { canDo, useAppointmentTypes } from '@/features/appointments/api';
import { useCurrentUser } from '@/features/auth/session';
import { byDay, useFreeSlots } from './api';
import { BookingDialog } from './BookingDialog';

/** Périodes de recherche usuelles au guichet (« un rendez-vous dans les 15 jours ? »). */
export const PERIODS = [
  { label: '7 jours', days: 7 },
  { label: '2 semaines', days: 14 },
  { label: '1 mois', days: 31 },
] as const;

export const MOMENTS = [
  { id: 'all', label: 'Toute la journée' },
  { id: 'morning', label: 'Matin' },
  { id: 'afternoon', label: 'Après-midi' },
] as const;
export type Moment = (typeof MOMENTS)[number]['id'];

const minutes = (s: SlotDto) => (new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 60_000;

/** Filtre pur (testé) : moment de la journée (heure locale du cabinet) et durée minimale du soin. */
export function filterSlots(slots: readonly SlotDto[], tz: string, moment: Moment, minMinutes = 0): SlotDto[] {
  return slots.filter((s) => {
    if (minutes(s) < minMinutes) return false;
    if (moment === 'all') return true;
    const hour = Number(formatTime(s.startsAt, tz).slice(0, 2));
    return moment === 'morning' ? hour < 13 : hour >= 13;
  });
}

/**
 * Vue « Créneaux libres » : répondre tout de suite à « avez-vous quelque chose dans les deux
 * semaines ? ». Période en un clic, matin ou après-midi, soin (créneau assez long), puis réserver.
 */
export function FreeSlotsView({ doctor, from }: { doctor: DoctorDto; from: string }) {
  const tz = doctor.timezone;
  const user = useCurrentUser();
  const [days, setDays] = useState<number>(PERIODS[1].days);
  const [moment, setMoment] = useState<Moment>('all');
  const [typeId, setTypeId] = useState('');
  const [booking, setBooking] = useState<SlotDto | null>(null);
  const slots = useFreeSlots(doctor, from, days);
  const { data: types = [] } = useAppointmentTypes(doctor.id);
  const active = types.filter((t) => t.isActive);
  const type = active.find((t) => t.id === typeId);
  const canBook = canDo(user.role, 'book');

  const found = filterSlots(slots.data ?? [], tz, moment, type?.durationMinutes);
  const groups = [...byDay(found, tz)];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Période" className="flex gap-1.5">
          {PERIODS.map((p) => (
            <Button
              key={p.days}
              size="sm"
              variant={days === p.days ? 'primary' : 'secondary'}
              aria-pressed={days === p.days}
              onClick={() => setDays(p.days)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div role="group" aria-label="Moment de la journée" className="flex gap-1.5">
          {MOMENTS.map((m) => (
            <Button
              key={m.id}
              size="sm"
              variant={moment === m.id ? 'primary' : 'secondary'}
              aria-pressed={moment === m.id}
              onClick={() => setMoment(m.id)}
            >
              {m.label}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-muted">
          Soin
          <Select className="h-8 w-56" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <option value="">Tous les soins</option>
            {active.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} ({t.durationMinutes} min)
              </option>
            ))}
          </Select>
        </label>
      </div>

      {slots.isError ? (
        <ErrorState error={slots.error} onRetry={() => void slots.refetch()} />
      ) : slots.isPending ? (
        <Spinner />
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState icon={<CalendarX />} title="Aucun créneau libre sur cette période">
            Élargissez la période ou le moment de la journée.
          </EmptyState>
        </Card>
      ) : (
        <>
          <p className="text-ink-muted" role="status" aria-label="Résultat de la recherche">
            {found.length} créneau{found.length > 1 ? 'x' : ''} libre{found.length > 1 ? 's' : ''} du{' '}
            {formatDayLong(`${from}T12:00:00Z`, 'UTC')} au {formatDayLong(`${addDays(from, days - 1)}T12:00:00Z`, 'UTC')}. Premier :{' '}
            <strong className="text-ink">
              {formatDayLong(found[0]!.startsAt, tz)} à {formatTime(found[0]!.startsAt, tz)}
            </strong>
          </p>
          <Card className="divide-y divide-border">
            {groups.map(([day, list]) => (
              <section key={day} aria-label={formatDayLong(list[0]!.startsAt, tz)} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <p className="w-48 shrink-0 pt-1 font-medium first-letter:uppercase">{formatDayLong(list[0]!.startsAt, tz)}</p>
                <div className="flex flex-1 flex-wrap gap-1.5">
                  {list.map((s) =>
                    canBook ? (
                      <Button
                        key={s.id}
                        size="sm"
                        variant="secondary"
                        aria-label={`Réserver ${formatDayLong(s.startsAt, tz)} à ${formatTime(s.startsAt, tz)}`}
                        onClick={() => setBooking(s)}
                      >
                        {formatTime(s.startsAt, tz)}
                      </Button>
                    ) : (
                      <span key={s.id} className="rounded-md border border-border px-2.5 py-1 text-sm tabular-nums">
                        {formatTime(s.startsAt, tz)}
                      </span>
                    ),
                  )}
                </div>
              </section>
            ))}
          </Card>
        </>
      )}
      <BookingDialog doctor={doctor} slot={booking} onClose={() => setBooking(null)} />
    </div>
  );
}
