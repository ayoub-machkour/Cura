/**
 * Liste d'attente : inscriptions (un dossier, un médecin, une plage de jours, un moment de la journée)
 * et propositions (un créneau libéré, réservé à un inscrit jusqu'à expires_at).
 * Les jours et le matin / l'après-midi s'entendent dans le fuseau du médecin.
 */
import type { Pool } from 'pg';
import { type Locale, WAITLIST_AFTERNOON_HOUR, type WaitlistPeriod } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';
import type { DeliverableToken } from '../push/push.repository';

export interface WaitlistRow {
  id: string;
  patientId: string;
  patientFirstName: string;
  patientLastName: string;
  doctorId: string;
  appointmentTypeId: string | null;
  fromDate: string;
  toDate: string;
  dayPeriod: WaitlistPeriod;
  createdAt: Date;
  position: number;
  addedByPatient: boolean;
  offerSlotId: string | null;
  offerStartsAt: Date | null;
  offerEndsAt: Date | null;
  offerExpiresAt: Date | null;
}

export interface OfferRow {
  offerId: string;
  entryId: string;
  patientId: string;
  patientFirstName: string;
  doctorId: string;
  doctorLastName: string;
  timezone: string;
  slotId: string;
  startsAt: Date;
  expiresAt: Date;
}

/** Proposition active : ni acceptée ni expirée à l'instant $now. */
const ACTIVE_OFFER = (now: string) => `o.accepted_at IS NULL AND o.expires_at > ${now}`;

const SELECT_ENTRIES = (now: string) => `
  SELECT e.id, e.patient_id AS "patientId", p.first_name AS "patientFirstName", p.last_name AS "patientLastName",
         e.doctor_id AS "doctorId", e.appointment_type_id AS "appointmentTypeId", to_char(e.from_date, 'YYYY-MM-DD') AS "fromDate", to_char(e.to_date, 'YYYY-MM-DD') AS "toDate",
         e.day_period AS "dayPeriod", e.created_at AS "createdAt",
         (SELECT count(*)::int FROM waitlist_entries x
           WHERE x.doctor_id = e.doctor_id AND x.status = 'waiting' AND (x.created_at, x.id) <= (e.created_at, e.id)) AS position,
         COALESCE(cu.role = 'patient', false) AS "addedByPatient",
         s.id AS "offerSlotId", s.starts_at AS "offerStartsAt", s.ends_at AS "offerEndsAt", o.expires_at AS "offerExpiresAt"
    FROM waitlist_entries e
    JOIN patients p ON p.id = e.patient_id
    LEFT JOIN users cu ON cu.id = e.created_by
    LEFT JOIN waitlist_offers o ON o.entry_id = e.id AND ${ACTIVE_OFFER(now)}
    LEFT JOIN slots s ON s.id = o.slot_id`;

export class WaitlistRepository {
  constructor(private readonly pool: Pool) {}

  async insert(
    e: {
      patientId: string;
      doctorId: string;
      appointmentTypeId?: string;
      fromDate: string;
      toDate: string;
      dayPeriod: WaitlistPeriod;
      createdBy: string;
    },
    db: Db,
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO waitlist_entries (patient_id, doctor_id, appointment_type_id, from_date, to_date, day_period, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [e.patientId, e.doctorId, e.appointmentTypeId ?? null, e.fromDate, e.toDate, e.dayPeriod, e.createdBy],
    );
    return rows[0]!.id;
  }

  async findById(id: string): Promise<{ id: string; patientId: string; doctorId: string; status: string } | null> {
    const { rows } = await this.pool.query(
      `SELECT id, patient_id AS "patientId", doctor_id AS "doctorId", status FROM waitlist_entries WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }

  async get(id: string, now: Date): Promise<WaitlistRow | null> {
    const { rows } = await this.pool.query<WaitlistRow>(`${SELECT_ENTRIES('$2')} WHERE e.id = $1`, [id, now]);
    return rows[0] ?? null;
  }

  /** Inscrits en attente chez un médecin, dans l'ordre où ils seront prévenus. */
  async listForDoctor(doctorId: string, now: Date): Promise<WaitlistRow[]> {
    const { rows } = await this.pool.query<WaitlistRow>(
      `${SELECT_ENTRIES('$2')} WHERE e.doctor_id = $1 AND e.status = 'waiting' ORDER BY e.created_at, e.id LIMIT 200`,
      [doctorId, now],
    );
    return rows;
  }

  async listForPatients(patientIds: readonly string[], now: Date): Promise<WaitlistRow[]> {
    const { rows } = await this.pool.query<WaitlistRow>(
      `${SELECT_ENTRIES('$2')} WHERE e.patient_id = ANY($1::uuid[]) AND e.status = 'waiting' ORDER BY e.created_at, e.id`,
      [patientIds, now],
    );
    return rows;
  }

  async setStatus(id: string, status: 'cancelled' | 'booked', db: Db = this.pool): Promise<void> {
    await db.query(`UPDATE waitlist_entries SET status = $2 WHERE id = $1 AND status = 'waiting'`, [id, status]);
  }

  /**
   * Le patient a pris rendez-vous chez ce médecin : ses inscriptions dont la plage contient ce jour
   * sont satisfaites, et la proposition de ce créneau (s'il y en avait une) est acceptée.
   */
  async markBooked(patientId: string, doctorId: string, slotId: string, startsAt: Date, db: Db): Promise<void> {
    await db.query(
      `UPDATE waitlist_offers o SET accepted_at = now()
         FROM waitlist_entries e
        WHERE o.entry_id = e.id AND o.slot_id = $2 AND e.patient_id = $1 AND o.accepted_at IS NULL`,
      [patientId, slotId],
    );
    await db.query(
      `UPDATE waitlist_entries e SET status = 'booked'
         FROM doctors d
        WHERE d.id = e.doctor_id AND e.patient_id = $1 AND e.doctor_id = $2 AND e.status = 'waiting'
          AND ($3::timestamptz AT TIME ZONE d.timezone)::date BETWEEN e.from_date AND e.to_date`,
      [patientId, doctorId, startsAt],
    );
  }

  /** Inscription retirée : sa proposition en cours prend fin (la place peut aller au suivant). */
  async endOffers(entryId: string, now: Date, db: Db): Promise<void> {
    await db.query(
      `UPDATE waitlist_offers SET expires_at = GREATEST(offered_at + interval '1 millisecond', $2)
        WHERE entry_id = $1 AND accepted_at IS NULL AND expires_at > $2`,
      [entryId, now],
    );
  }

  /**
   * Une seule attribution de place à la fois par médecin (jusqu'au commit) : deux annulations, un
   * balayage et une inscription simultanés ne proposent jamais la même place à deux inscrits, ni deux
   * places au même inscrit. Les lectures qui suivent voient les propositions déjà commitées.
   */
  async lockDoctorOffers(doctorId: string, db: Db): Promise<void> {
    await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('waitlist-offers:' || $1, 0))`, [doctorId]);
  }

  /** Proposition en cours pour ce créneau (n'importe quel inscrit) ? */
  async hasActiveOffer(slotId: string, now: Date, db: Db): Promise<boolean> {
    const { rows } = await db.query<{ taken: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.slot_id = $1 AND ${ACTIVE_OFFER('$2')}) AS taken`,
      [slotId, now],
    );
    return rows[0]!.taken;
  }

  /** Une proposition active pour ce créneau, au profit d'un autre dossier que ceux-ci ? */
  async offeredToOthers(slotId: string, patientIds: readonly string[], now: Date, db: Db): Promise<boolean> {
    const { rows } = await db.query<{ taken: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM waitlist_offers o JOIN waitlist_entries e ON e.id = o.entry_id
          WHERE o.slot_id = $1 AND ${ACTIVE_OFFER('$3')} AND NOT (e.patient_id = ANY($2::uuid[]))) AS taken`,
      [slotId, patientIds, now],
    );
    return rows[0]!.taken;
  }

  /**
   * Propose le créneau (verrouillé par l'appelant, libre et réservable en ligne) au plus ancien inscrit
   * qui correspond : jour dans sa plage, bon moment de la journée, jamais proposé à lui, pas déjà une
   * autre proposition en cours, et sans rendez-vous chez ce médecin plus tôt ou en même temps.
   * `quietMinutes` (créneaux déjà libres) : pas un inscrit qui a reçu une proposition il y a moins longtemps.
   */
  async offerToNext(slotId: string, now: Date, expiresAt: Date, db: Db, quietMinutes: number | null = null): Promise<OfferRow | null> {
    const { rows } = await db.query<OfferRow>(
      `WITH slot AS (
         SELECT s.id, s.doctor_id, s.starts_at, s.ends_at, d.timezone, d.last_name,
                s.starts_at AT TIME ZONE d.timezone AS local_start
           FROM slots s JOIN doctors d ON d.id = s.doctor_id
          WHERE s.id = $1
       ),
       candidate AS (
         SELECT e.id, e.patient_id
           FROM waitlist_entries e, slot
          WHERE e.doctor_id = slot.doctor_id AND e.status = 'waiting'
            AND slot.local_start::date BETWEEN e.from_date AND e.to_date
            AND (e.day_period = 'any'
                 OR (e.day_period = 'morning' AND extract(hour FROM slot.local_start) < ${WAITLIST_AFTERNOON_HOUR})
                 OR (e.day_period = 'afternoon' AND extract(hour FROM slot.local_start) >= ${WAITLIST_AFTERNOON_HOUR}))
            AND NOT EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.entry_id = e.id AND (o.slot_id = slot.id OR ${ACTIVE_OFFER('$2')}))
            AND ($4::int IS NULL OR NOT EXISTS (SELECT 1 FROM waitlist_offers q WHERE q.entry_id = e.id AND q.offered_at > $2::timestamptz - make_interval(mins => $4::int)))
            AND NOT EXISTS (SELECT 1 FROM appointments a
                             WHERE a.patient_id = e.patient_id AND a.status IN ('scheduled', 'confirmed', 'checked_in', 'in_consultation')
                               AND ((a.doctor_id = slot.doctor_id AND a.starts_at <= slot.starts_at)
                                    OR tstzrange(a.starts_at, a.ends_at) && tstzrange(slot.starts_at, slot.ends_at)))
          ORDER BY e.created_at, e.id
          LIMIT 1
          FOR UPDATE OF e SKIP LOCKED
       ),
       offer AS (
         INSERT INTO waitlist_offers (entry_id, slot_id, offered_at, expires_at)
         SELECT candidate.id, $1, $2, $3 FROM candidate
         RETURNING id, entry_id, expires_at
       )
       SELECT offer.id AS "offerId", offer.entry_id AS "entryId", c.patient_id AS "patientId", p.first_name AS "patientFirstName",
              slot.doctor_id AS "doctorId", slot.last_name AS "doctorLastName", slot.timezone,
              slot.id AS "slotId", slot.starts_at AS "startsAt", offer.expires_at AS "expiresAt"
         FROM offer JOIN candidate c ON c.id = offer.entry_id JOIN patients p ON p.id = c.patient_id, slot`,
      [slotId, now, expiresAt, quietMinutes],
    );
    return rows[0] ?? null;
  }

  /** Événement temps réel + notification « une place s'est libérée », dans la transaction de la proposition. */
  async insertOfferEvent(offer: OfferRow, db: Db): Promise<void> {
    const payload = {
      entryId: offer.entryId,
      patientId: offer.patientId,
      doctorId: offer.doctorId,
      slotId: offer.slotId,
      startsAt: offer.startsAt.toISOString(),
      expiresAt: offer.expiresAt.toISOString(),
    };
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
       VALUES ('waitlist', $1, 'waitlist.offered', $2) RETURNING id::text AS id`,
      [offer.entryId, JSON.stringify(payload)],
    );
    await db.query(
      `INSERT INTO notifications (audience, kind, doctor_id, patient_id, starts_at, source_event_id)
       VALUES ('patient', 'waitlist_offer', $1, $2, $3, $4)`,
      [offer.doctorId, offer.patientId, offer.startsAt, rows[0]!.id],
    );
  }

  /**
   * Créneaux DÉJÀ libres qui correspondent à un inscrit sans proposition (ils ne se « libèrent » jamais,
   * donc aucune annulation ne les proposerait) : libres, réservables en ligne, après le délai de
   * prévenance, sans proposition en cours. Pour ne pas harceler : un inscrit qui a reçu une proposition
   * dans les `quietMinutes` dernières minutes est laissé tranquille.
   */
  async openSlotsForWaiting(now: Date, earliest: Date, quietMinutes: number, limit: number, doctorId: string | null = null): Promise<string[]> {
    const { rows } = await this.pool.query<{ slotId: string }>(
      `SELECT s.id AS "slotId"
         FROM slots s JOIN doctors d ON d.id = s.doctor_id
        WHERE s.status = 'open' AND s.online_bookable AND s.starts_at > $2
          AND ($5::uuid IS NULL OR s.doctor_id = $5)
          AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id AND a.status NOT IN ('cancelled', 'no_show'))
          AND NOT EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.slot_id = s.id AND ${ACTIVE_OFFER('$1')})
          AND EXISTS (
            SELECT 1 FROM waitlist_entries e
             WHERE e.doctor_id = s.doctor_id AND e.status = 'waiting'
               AND (s.starts_at AT TIME ZONE d.timezone)::date BETWEEN e.from_date AND e.to_date
               AND (e.day_period = 'any'
                    OR (e.day_period = 'morning' AND extract(hour FROM s.starts_at AT TIME ZONE d.timezone) < ${WAITLIST_AFTERNOON_HOUR})
                    OR (e.day_period = 'afternoon' AND extract(hour FROM s.starts_at AT TIME ZONE d.timezone) >= ${WAITLIST_AFTERNOON_HOUR}))
               AND NOT EXISTS (SELECT 1 FROM waitlist_offers o
                                WHERE o.entry_id = e.id
                                  AND (o.slot_id = s.id OR o.offered_at > $1::timestamptz - make_interval(mins => $3) OR ${ACTIVE_OFFER('$1')})))
        ORDER BY s.starts_at
        LIMIT $4`,
      [now, earliest, quietMinutes, limit, doctorId],
    );
    return rows.map((r) => r.slotId);
  }

  /** Propositions arrivées à échéance sans réservation, dont le créneau est encore à venir. */
  async expiredOfferSlots(now: Date, limit: number): Promise<string[]> {
    const { rows } = await this.pool.query<{ slotId: string }>(
      `SELECT DISTINCT ON (o.slot_id) o.slot_id AS "slotId"
         FROM waitlist_offers o JOIN slots s ON s.id = o.slot_id
        WHERE o.accepted_at IS NULL AND o.expires_at <= $1 AND s.starts_at > $1
          AND NOT EXISTS (SELECT 1 FROM waitlist_offers n WHERE n.slot_id = o.slot_id AND n.expires_at > $1)
        ORDER BY o.slot_id
        LIMIT $2`,
      [now, limit],
    );
    return rows.map((r) => r.slotId);
  }

  /** Inscriptions dont la plage est passée (dernier jour terminé dans le fuseau du médecin). */
  async expireEnded(now: Date): Promise<number> {
    const { rowCount } = await this.pool.query(
      `UPDATE waitlist_entries e SET status = 'expired'
         FROM doctors d
        WHERE d.id = e.doctor_id AND e.status = 'waiting' AND e.to_date < ($1::timestamptz AT TIME ZONE d.timezone)::date`,
      [now],
    );
    return rowCount ?? 0;
  }

  /** Téléphones du patient et des proches qui gèrent son dossier. */
  async pushTokens(patientId: string): Promise<(DeliverableToken & { locale: Locale })[]> {
    const { rows } = await this.pool.query<DeliverableToken & { locale: Locale }>(
      `SELECT t.id, t.token, u.locale
         FROM push_tokens t
         JOIN users u ON u.id = t.user_id AND u.is_active
        WHERE t.disabled_at IS NULL
          AND (u.patient_id = $1 OR u.id IN (SELECT g.user_id FROM patient_guardians g WHERE g.patient_id = $1))`,
      [patientId],
    );
    return rows;
  }
}
