/**
 * Jours de fermeture du cabinet : jours fériés marocains (fermés par défaut, le cabinet peut choisir de
 * travailler) et congés ou absences du médecin. Un jour fermé :
 *  - n'a aucun créneau proposé, ni en ligne ni au guichet, et la génération d'horaires le saute ;
 *  - perd ses créneaux libres dès la fermeture enregistrée ;
 *  - garde ses rendez-vous déjà pris, listés pour être déplacés ou annulés (le patient est alors prévenu).
 */
import type {
  AppointmentInClosure,
  ClosureDto,
  ClosureReason,
  ClosuresOverviewDto,
  CreateClosureResponse,
  HolidayDto,
} from '@cura/shared';
import { addDays, localDate } from '@cura/shared';
import type { Pool } from 'pg';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { Db, TransactionManager } from '../../infra/db/transaction';
import type { AppLogger } from '../../infra/logger';
import type { DoctorsRepository } from '../doctors/doctors.repository';
import type { SlotsRepository } from '../slots/slots.repository';
import { holidaysBetween } from './holidays';

interface Deps {
  pool: Pool;
  tx: TransactionManager;
  slots: SlotsRepository;
  doctors: DoctorsRepository;
  clock: Clock;
  logger: AppLogger;
  /** Annulation d'un rendez-vous (le patient reçoit un mot d'excuses). */
  cancel: (appointmentId: string, principal: AuthPrincipal, reason: string) => Promise<unknown>;
}

interface ClosureRow {
  id: string;
  from: string;
  to: string;
  reason: ClosureReason;
  note: string | null;
}

/** Toutes les dates d'une période (incluses). */
function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export class ClosuresService {
  constructor(private readonly deps: Deps) {}

  private async doctor(doctorId: string) {
    const doctor = await this.deps.doctors.findById(doctorId);
    if (!doctor) throw new NotFoundError('Médecin');
    return doctor;
  }

  /** Jours fermés d'une période (dates du cabinet) : fériés non ouverts, et congés. */
  async closedDays(doctorId: string, from: string, to: string, db: Db = this.deps.pool): Promise<string[]> {
    const closed = new Set<string>();
    const holidays = holidaysBetween(from, to);
    if (holidays.length > 0) {
      const { rows: openings } = await db.query<{ day: string }>(
        `SELECT day::text AS day FROM holiday_openings WHERE doctor_id = $1 AND day BETWEEN $2 AND $3`,
        [doctorId, from, to],
      );
      const open = new Set(openings.map((o) => o.day));
      for (const h of holidays) if (!open.has(h.date)) closed.add(h.date);
    }
    const { rows: closures } = await db.query<{ from: string; to: string }>(
      `SELECT greatest(from_date, $2::date)::text AS "from", least(to_date, $3::date)::text AS "to"
         FROM closures WHERE doctor_id = $1 AND from_date <= $3 AND to_date >= $2`,
      [doctorId, from, to],
    );
    for (const c of closures) for (const d of daysOf(c.from, c.to)) closed.add(d);
    return [...closed].sort();
  }

  /** Le cabinet est-il fermé à cet instant (jour du cabinet, dans son fuseau) ? */
  async isClosed(doctorId: string, at: Date, db: Db = this.deps.pool): Promise<boolean> {
    // Sur la connexion de l'appelant : appelé pendant une réservation, verrou tenu.
    const { rows } = await db.query<{ timezone: string }>(`SELECT timezone FROM doctors WHERE id = $1`, [doctorId]);
    if (!rows[0]) return false;
    const day = localDate(at, rows[0].timezone);
    return (await this.closedDays(doctorId, day, day, db)).length > 0;
  }

  /** Rendez-vous actifs pris sur ces jours (à déplacer ou annuler). */
  private async appointmentsOn(doctorId: string, timezone: string, days: readonly string[], db: Db = this.deps.pool): Promise<(AppointmentInClosure & { day: string })[]> {
    if (days.length === 0) return [];
    const { rows } = await db.query<{ appointmentId: string; startsAt: Date; patientFirstName: string; patientLastName: string; day: string }>(
      `SELECT a.id AS "appointmentId", a.starts_at AS "startsAt", p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
              (a.starts_at AT TIME ZONE $2)::date::text AS day
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.doctor_id = $1 AND a.status IN ('scheduled', 'confirmed') AND a.starts_at > $4
          AND (a.starts_at AT TIME ZONE $2)::date = ANY($3::date[])
        ORDER BY a.starts_at`,
      [doctorId, timezone, days, this.deps.clock.now()],
    );
    return rows.map((r) => ({ ...r, startsAt: r.startsAt.toISOString() }));
  }

  /** Jours fériés des 12 prochains mois, et congés en cours ou à venir, avec leurs rendez-vous. */
  async overview(doctorId: string): Promise<ClosuresOverviewDto> {
    const doctor = await this.doctor(doctorId);
    const today = localDate(this.deps.clock.now(), doctor.timezone);
    const until = addDays(today, 365);
    const holidays = holidaysBetween(today, until);
    const { rows: openings } = await this.deps.pool.query<{ day: string }>(
      `SELECT day::text AS day FROM holiday_openings WHERE doctor_id = $1 AND day >= $2`,
      [doctorId, today],
    );
    const open = new Set(openings.map((o) => o.day));
    const { rows: closures } = await this.deps.pool.query<ClosureRow>(
      `SELECT id, from_date::text AS "from", to_date::text AS "to", reason, note
         FROM closures WHERE doctor_id = $1 AND to_date >= $2 ORDER BY from_date`,
      [doctorId, today],
    );
    const allDays = [...holidays.filter((h) => !open.has(h.date)).map((h) => h.date), ...closures.flatMap((c) => daysOf(c.from, c.to))];
    const appointments = await this.appointmentsOn(doctorId, doctor.timezone, [...new Set(allDays)]);
    const on = (days: readonly string[]) => appointments.filter((a) => days.includes(a.day)).map(({ day: _day, ...a }) => a);
    return {
      holidays: holidays.map(
        (h): HolidayDto => ({ date: h.date, key: h.key, estimated: h.estimated, open: open.has(h.date), appointments: open.has(h.date) ? [] : on([h.date]) }),
      ),
      closures: closures.map((c): ClosureDto => ({ ...c, appointments: on(daysOf(c.from, c.to)) })),
    };
  }

  async create(
    doctorId: string,
    input: { from: string; to: string; reason: ClosureReason; note: string | null },
    principal: AuthPrincipal,
  ): Promise<CreateClosureResponse> {
    const doctor = await this.doctor(doctorId);
    const now = this.deps.clock.now();
    if (input.to < localDate(now, doctor.timezone)) {
      throw new BusinessRuleError('CLOSURE_IN_PAST', 'Cette période est déjà passée.');
    }
    const { closure, removedSlots } = await this.deps.tx.run(async (db) => {
      const { rows } = await db.query<ClosureRow>(
        `INSERT INTO closures (doctor_id, from_date, to_date, reason, note, created_by) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, from_date::text AS "from", to_date::text AS "to", reason, note`,
        [doctorId, input.from, input.to, input.reason, input.note, principal.sub],
      );
      const removedSlots = await this.deps.slots.removeFreeSlotsOn(doctorId, doctor.timezone, daysOf(input.from, input.to), now, db);
      return { closure: rows[0]!, removedSlots };
    });
    const appointments = (await this.appointmentsOn(doctorId, doctor.timezone, daysOf(closure.from, closure.to))).map(({ day: _day, ...a }) => a);
    this.deps.logger.info({ event: 'closure.created', doctorId, from: closure.from, to: closure.to, removedSlots, appointments: appointments.length, actorId: principal.sub }, 'closure created');
    return { closure: { ...closure, appointments }, removedSlots };
  }

  /** Retire une fermeture. Les créneaux ne reviennent pas tout seuls : le cabinet régénère ses horaires. */
  async remove(doctorId: string, id: string, principal: AuthPrincipal): Promise<void> {
    const { rowCount } = await this.deps.pool.query(`DELETE FROM closures WHERE id = $1 AND doctor_id = $2`, [id, doctorId]);
    if (!rowCount) throw new NotFoundError('Fermeture');
    this.deps.logger.info({ event: 'closure.removed', doctorId, actorId: principal.sub }, 'closure removed');
  }

  /** Jour férié : le cabinet travaille (open) ou reste fermé (par défaut). */
  async setHolidayOpen(doctorId: string, date: string, open: boolean, principal: AuthPrincipal): Promise<{ removedSlots: number }> {
    const doctor = await this.doctor(doctorId);
    if (!holidaysBetween(date, date).length) throw new BusinessRuleError('NOT_A_HOLIDAY', 'Ce jour n’est pas un jour férié.');
    if (open) {
      await this.deps.pool.query(
        `INSERT INTO holiday_openings (doctor_id, day, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [doctorId, date, principal.sub],
      );
      return { removedSlots: 0 };
    }
    return this.deps.tx.run(async (db) => {
      await db.query(`DELETE FROM holiday_openings WHERE doctor_id = $1 AND day = $2`, [doctorId, date]);
      return { removedSlots: await this.deps.slots.removeFreeSlotsOn(doctorId, doctor.timezone, [date], this.deps.clock.now(), db) };
    });
  }

  /** Annule les rendez-vous pris sur les jours fermés de cette période ; chaque patient reçoit des excuses. */
  async cancelAppointments(doctorId: string, from: string, to: string, principal: AuthPrincipal): Promise<{ cancelled: number }> {
    const doctor = await this.doctor(doctorId);
    const closed = await this.closedDays(doctorId, from, to);
    const appointments = await this.appointmentsOn(doctorId, doctor.timezone, closed);
    let cancelled = 0;
    for (const a of appointments) {
      await this.deps.cancel(a.appointmentId, principal, 'Cabinet fermé ce jour-là');
      cancelled++;
    }
    // Les créneaux ainsi libérés ne doivent pas être proposés : ces jours-là, le cabinet est fermé.
    if (cancelled > 0) await this.deps.tx.run((db) => this.deps.slots.removeFreeSlotsOn(doctorId, doctor.timezone, closed, this.deps.clock.now(), db));
    this.deps.logger.info({ event: 'closure.appointments_cancelled', doctorId, cancelled, actorId: principal.sub }, 'appointments cancelled for closure');
    return { cancelled };
  }
}
