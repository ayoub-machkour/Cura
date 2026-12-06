import type { Pool } from 'pg';
import { type Db, isPgError, PgErrorCode } from '../../infra/db/transaction';
import { SlotUnavailableError } from '../booking/booking.errors';

export interface SlotRecord {
  id: string;
  doctorId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface LockedSlot extends SlotRecord {
  status: 'open' | 'blocked';
  onlineBookable: boolean;
}

/** Statuts qui "occupent" un créneau, aligné avec les WHERE des contraintes SQL. */
export const ACTIVE_APPOINTMENT_SQL = `a.status NOT IN ('cancelled', 'no_show')`;

const COLUMNS = `s.id, s.doctor_id AS "doctorId", s.starts_at AS "startsAt", s.ends_at AS "endsAt"`;

/** Filtre commun "créneau réellement disponible". */
const AVAILABLE_SQL = `
  s.status = 'open'
  AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND ${ACTIVE_APPOINTMENT_SQL})`;

export class SlotsRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * Retire les créneaux LIBRES à venir de ces jours (fermeture). Un créneau qui porte un rendez-vous
   * actif n'est jamais touché : le rendez-vous est à déplacer ou à annuler par le cabinet.
   */
  async removeFreeSlotsOn(doctorId: string, timezone: string, days: readonly string[], now: Date, db: Db): Promise<number> {
    if (days.length === 0) return 0;
    const { rows } = await db.query<{ id: string }>(
      `SELECT s.id FROM slots s
        WHERE s.doctor_id = $1 AND s.starts_at > $4
          AND (s.starts_at AT TIME ZONE $2)::date = ANY($3::date[])
          AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND ${ACTIVE_APPOINTMENT_SQL})
          FOR UPDATE OF s`,
      [doctorId, timezone, days, now],
    );
    if (rows.length === 0) return 0;
    // Verrou acquis : on relit (nouvel instantané). Une réservation commitée pendant l'attente du verrou
    // a pris le créneau : il reste. Plus aucune ne peut arriver, la réservation verrouille d'abord le créneau.
    const { rows: free } = await db.query<{ id: string }>(
      `SELECT id FROM unnest($1::uuid[]) AS s(id)
        WHERE NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND ${ACTIVE_APPOINTMENT_SQL})`,
      [rows.map((r) => r.id)],
    );
    const ids = free.map((r) => r.id);
    if (ids.length === 0) return 0;
    await db.query(`UPDATE appointments SET slot_id = NULL WHERE slot_id = ANY($1::uuid[]) AND status IN ('cancelled', 'no_show')`, [ids]);
    await db.query(`DELETE FROM slots WHERE id = ANY($1::uuid[])`, [ids]);
    return ids.length;
  }

  /**
   * SELECT … FOR UPDATE : sérialise toutes les transactions qui visent CE créneau.
   * La seconde attend que la première commite, puis relit la ligne à jour.
   * Au-delà de lock_timeout → SlotUnavailableError(LOCK_CONTENTION).
   */
  async lockForBooking(slotId: string, tx: Db): Promise<LockedSlot | null> {
    try {
      const { rows } = await tx.query<LockedSlot>(
        `SELECT ${COLUMNS}, s.status, s.online_bookable AS "onlineBookable"
           FROM slots s
          WHERE s.id = $1
            FOR UPDATE`,
        [slotId],
      );
      return rows[0] ?? null;
    } catch (err) {
      if (isPgError(err) && err.code === PgErrorCode.LockNotAvailable) {
        throw new SlotUnavailableError(slotId, 'LOCK_CONTENTION');
      }
      throw err;
    }
  }

  /**
   * Requête DISTINCTE exécutée APRÈS le verrou : en READ COMMITTED chaque instruction
   * prend un nouveau snapshot, elle voit donc le RDV que la transaction concurrente
   * vient de commiter.
   */
  async hasActiveAppointment(slotId: string, tx: Db): Promise<boolean> {
    const { rows } = await tx.query<{ taken: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = $1 AND ${ACTIVE_APPOINTMENT_SQL}) AS taken`,
      [slotId],
    );
    return rows[0]?.taken ?? false;
  }

  async findById(slotId: string): Promise<SlotRecord | null> {
    const { rows } = await this.pool.query<SlotRecord>(`SELECT ${COLUMNS} FROM slots s WHERE s.id = $1`, [slotId]);
    return rows[0] ?? null;
  }

  /** Créneaux libres d'un médecin sur une période, keyset (starts_at, id) sur uq_slots_doctor_start. */
  async listAvailable(params: {
    doctorId: string;
    from: Date;
    to: Date;
    onlineOnly: boolean;
    minDurationMinutes: number;
    limit: number;
    /** Seulement les créneaux qui ne sont pas terminés à cet instant (un créneau en cours compte). */
    endsAfter: Date;
    /** null : tout montrer (cabinet). Sinon cacher les places proposées à d'autres dossiers que ceux-ci. */
    offersVisibleTo?: readonly string[] | null;
    /** Jours de fermeture (dates du cabinet, dans ce fuseau) : aucun créneau proposé. */
    closed?: { days: readonly string[]; timezone: string };
    after?: readonly [string, string];
  }): Promise<SlotRecord[]> {
    const values: unknown[] = [
      params.doctorId,
      params.from,
      params.to,
      params.onlineOnly,
      params.minDurationMinutes,
      params.limit + 1,
      params.endsAfter,
    ];
    let offers = '';
    if (params.offersVisibleTo) {
      values.push(params.offersVisibleTo);
      offers = `AND NOT EXISTS (SELECT 1 FROM waitlist_offers o JOIN waitlist_entries e ON e.id = o.entry_id
                     WHERE o.slot_id = s.id AND o.accepted_at IS NULL AND o.expires_at > $7
                       AND NOT (e.patient_id = ANY($${values.length}::uuid[])))`;
    }
    let closed = '';
    if (params.closed && params.closed.days.length > 0) {
      values.push(params.closed.timezone, params.closed.days);
      closed = `AND NOT ((s.starts_at AT TIME ZONE $${values.length - 1})::date = ANY($${values.length}::date[]))`;
    }
    let keyset = '';
    if (params.after) {
      values.push(params.after[0], params.after[1]);
      keyset = `AND (s.starts_at, s.id) > ($${values.length - 1}::timestamptz, $${values.length}::uuid)`;
    }
    const { rows } = await this.pool.query<SlotRecord>(
      `SELECT ${COLUMNS}
         FROM slots s
        WHERE s.doctor_id = $1
          AND s.starts_at >= $2 AND s.starts_at < $3
          AND s.ends_at > $7
          AND ($4::boolean = false OR s.online_bookable)
          AND s.ends_at - s.starts_at >= make_interval(mins => $5::int)
          AND ${AVAILABLE_SQL}
          ${offers}
          ${closed}
          ${keyset}
        ORDER BY s.starts_at, s.id
        LIMIT $6`,
      values,
    );
    return rows;
  }

  /**
   * Créneaux libres les plus proches (dans le temps) d'un instant donné.
   * Fenêtre de ±14 jours : la requête reste un range scan sur (doctor_id, starts_at).
   */
  async findNearestAvailable(q: {
    doctorId: string;
    around: Date;
    notBefore: Date;
    minDurationMinutes: number;
    onlineOnly: boolean;
    excludeSlotIds: string[];
    limit: number;
  }): Promise<SlotRecord[]> {
    const { rows } = await this.pool.query<SlotRecord>(
      `SELECT ${COLUMNS}
         FROM slots s
        WHERE s.doctor_id = $1
          AND ($2::boolean = false OR s.online_bookable)
          AND s.starts_at >= GREATEST($3::timestamptz, $4::timestamptz - interval '14 days')
          AND s.starts_at <= $4::timestamptz + interval '14 days'
          AND s.ends_at - s.starts_at >= make_interval(mins => $5::int)
          AND NOT (s.id = ANY($6::uuid[]))
          AND ${AVAILABLE_SQL}
        ORDER BY abs(extract(epoch FROM s.starts_at - $4::timestamptz)), s.starts_at
        LIMIT $7`,
      [q.doctorId, q.onlineOnly, q.notBefore, q.around, q.minDurationMinutes, q.excludeSlotIds, q.limit],
    );
    return rows;
  }

  /**
   * Génère les créneaux dans le fuseau du médecin, entièrement en SQL (gestion exacte
   * des changements d'heure). Les créneaux déjà existants ou chevauchants sont ignorés
   * (ON CONFLICT DO NOTHING couvre aussi la contrainte d'exclusion) : opération idempotente.
   */
  /**
   * Remplace les horaires d'un médecin sur une période (dans la transaction `db`), à partir de `now` :
   * - créneau existant identique à un créneau voulu : conservé (rouvert s'il avait été retiré, option
   *   « réservable en ligne » mise à jour) ;
   * - créneau libre hors des nouveaux horaires : supprimé. Les rendez-vous annulés ou absents qu'il
   *   portait (statuts définitifs) gardent leurs horaires mais lâchent le créneau : un créneau gardé
   *   « bloqué » empêcherait les nouveaux créneaux qui le chevauchent (trou dans l'agenda) ;
   * - créneau qui porte un rendez-vous actif : JAMAIS touché, signalé s'il sort des horaires ;
   * - créneaux voulus manquants : créés (sauf s'ils chevauchent un créneau conservé).
   * Les créneaux de la période sont verrouillés : une réservation simultanée attend la fin.
   */
  async replaceSchedule(params: ScheduleParams, db: Db): Promise<ScheduleOutcome> {
    const { rows: wanted } = await db.query<{ startsAt: Date; endsAt: Date }>(
      `SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM (
         SELECT (d + r.s::time + make_interval(mins => $6::int * i)) AT TIME ZONE $1 AS starts_at,
                (d + r.s::time + make_interval(mins => $6::int * (i + 1))) AT TIME ZONE $1 AS ends_at
           FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') AS d
          CROSS JOIN unnest($4::text[], $5::text[]) AS r(s, e)
          CROSS JOIN LATERAL generate_series(0, floor(extract(epoch FROM (r.e::time - r.s::time)) / 60 / $6::int)::int - 1) AS i
          WHERE extract(isodow FROM d)::int = ANY($7::int[])
            AND NOT (d::date = ANY($9::date[]))
       ) w
       WHERE starts_at > $8
       ORDER BY starts_at`,
      [
        params.timezone,
        params.from,
        params.to,
        params.ranges.map((r) => r.start),
        params.ranges.map((r) => r.end),
        params.slotMinutes,
        params.weekdays,
        params.now,
        params.closedDays,
      ],
    );

    const { rows: existing } = await db.query<{
      id: string;
      startsAt: Date;
      endsAt: Date;
      status: 'open' | 'blocked';
      booked: boolean;
      weekday: number;
      localStart: string;
      localEnd: string;
    }>(
      `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status,
              extract(isodow FROM s.starts_at AT TIME ZONE $5)::int AS weekday,
              to_char(s.starts_at AT TIME ZONE $5, 'HH24:MI') AS "localStart",
              to_char(s.ends_at AT TIME ZONE $5, 'HH24:MI') AS "localEnd",
              EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND ${ACTIVE_APPOINTMENT_SQL}) AS booked
         FROM slots s
        WHERE s.doctor_id = $1
          AND s.starts_at > $4
          AND s.starts_at >= ($2::date::timestamp AT TIME ZONE $5)
          AND s.starts_at < (($3::date + 1)::timestamp AT TIME ZONE $5)
        ORDER BY s.starts_at
          FOR UPDATE OF s`,
      [params.doctorId, params.from, params.to, params.now, params.timezone],
    );

    // Verrous acquis : on relit les réservations (nouvel instantané). Celles commitées pendant l'attente
    // du verrou comptent, sinon on supprimerait un créneau qui vient d'être pris.
    if (existing.length > 0) {
      const { rows: bookedNow } = await db.query<{ id: string }>(
        `SELECT id FROM unnest($1::uuid[]) AS s(id)
          WHERE EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND ${ACTIVE_APPOINTMENT_SQL})`,
        [existing.map((e) => e.id)],
      );
      const booked = new Set(bookedNow.map((r) => r.id));
      for (const e of existing) e.booked = booked.has(e.id);
    }

    const key = (a: Date, b: Date) => `${a.getTime()}:${b.getTime()}`;
    // Un rendez-vous est « dans les horaires » s'il tombe un jour choisi, entièrement dans une plage,
    // quelle que soit la durée de son créneau (ex. ancien créneau de 30 min, nouveaux de 20 min).
    const withinHours = (slot: { weekday: number; localStart: string; localEnd: string }) =>
      params.weekdays.includes(slot.weekday) &&
      slot.localEnd > slot.localStart &&
      params.ranges.some((r) => slot.localStart >= r.start && slot.localEnd <= r.end);
    const missing = new Map(wanted.map((w) => [key(w.startsAt, w.endsAt), w]));
    const keep: string[] = [];
    const remove: string[] = [];
    const outsideIds: string[] = [];
    for (const slot of existing) {
      const k = key(slot.startsAt, slot.endsAt);
      if (missing.has(k)) {
        missing.delete(k);
        keep.push(slot.id);
      } else if (slot.booked) {
        if (withinHours(slot)) keep.push(slot.id);
        else outsideIds.push(slot.id);
      } else {
        remove.push(slot.id);
      }
    }

    if (keep.length > 0) {
      // Un créneau gardé avec son rendez-vous n'a pas à changer de statut : seuls les créneaux voulus sont rouverts.
      await db.query(`UPDATE slots SET status = 'open', online_bookable = $2 WHERE id = ANY($1::uuid[])`, [keep, params.onlineBookable]);
    }
    if (remove.length > 0) {
      // Ces créneaux ne portent aucun RDV actif (verrouillés) : seulement des annulés ou manqués.
      await db.query(`UPDATE appointments SET slot_id = NULL WHERE slot_id = ANY($1::uuid[]) AND status IN ('cancelled', 'no_show')`, [remove]);
      await db.query(`DELETE FROM slots WHERE id = ANY($1::uuid[])`, [remove]);
    }

    const toCreate = [...missing.values()];
    const { rows: created } = toCreate.length
      ? await db.query<{ day: string }>(
          `INSERT INTO slots (doctor_id, starts_at, ends_at, online_bookable)
           SELECT $1, s, e, $4 FROM unnest($2::timestamptz[], $3::timestamptz[]) AS t(s, e)
           ON CONFLICT DO NOTHING
           RETURNING to_char(starts_at AT TIME ZONE $5, 'YYYY-MM-DD') AS day`,
          [params.doctorId, toCreate.map((w) => w.startsAt), toCreate.map((w) => w.endsAt), params.onlineBookable, params.timezone],
        )
      : { rows: [] };

    const { rows: outside } = outsideIds.length
      ? await db.query<OutsideRow>(
          `SELECT a.id AS "appointmentId", a.starts_at AS "startsAt", p.first_name AS "patientFirstName", p.last_name AS "patientLastName"
             FROM appointments a JOIN patients p ON p.id = a.patient_id
            WHERE a.slot_id = ANY($1::uuid[]) AND ${ACTIVE_APPOINTMENT_SQL}
            ORDER BY a.starts_at
            LIMIT 50`,
          [outsideIds],
        )
      : { rows: [] };

    return {
      created: created.length,
      removed: remove.length,
      unchanged: keep.length,
      skipped: toCreate.length - created.length,
      createdDays: [...new Set(created.map((r) => r.day))].sort(),
      outside,
      outsideCount: outsideIds.length,
    };
  }
}

export interface ScheduleParams {
  doctorId: string;
  timezone: string;
  from: string;
  to: string;
  weekdays: number[];
  ranges: { start: string; end: string }[];
  slotMinutes: number;
  onlineBookable: boolean;
  now: Date;
  /** Jours de fermeture (fériés, congés) : aucun créneau voulu, les créneaux libres y sont retirés. */
  closedDays: string[];
}

export interface OutsideRow {
  appointmentId: string;
  startsAt: Date;
  patientFirstName: string;
  patientLastName: string;
}

export interface ScheduleOutcome {
  created: number;
  removed: number;
  unchanged: number;
  skipped: number;
  createdDays: string[];
  outside: OutsideRow[];
  outsideCount: number;
}
