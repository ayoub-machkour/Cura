/**
 * Statistiques d'un médecin sur une période de jours LOCAUX (fuseau du médecin), converties en
 * bornes UTC pour rester un range scan sur ix_appointments_doctor_time.
 * Lecture seule, agrégats uniquement : aucune donnée nominative ni médicale ne sort d'ici.
 */
import type { Pool } from 'pg';
import type { StatsCareDto, StatsDayDto, StatsHourDto, StatsSummaryDto } from '@cura/shared';

/** Bornes UTC [lo, hi) de la période ($2..$3 inclus, jours locaux) et rendez-vous qu'elle contient. */
const PERIOD = `
  r AS (
    SELECT timezone AS tz,
           ($2::date)::timestamp AT TIME ZONE timezone     AS lo,
           ($3::date + 1)::timestamp AT TIME ZONE timezone AS hi
      FROM doctors WHERE id = $1
  ),
  a AS (
    SELECT ap.*, t.label, t.default_price_cents AS price, ap.starts_at AT TIME ZONE r.tz AS local_start,
           (SELECT u.role FROM appointment_status_changes c LEFT JOIN users u ON u.id = c.actor_user_id
             WHERE c.appointment_id = ap.id AND c.to_status = 'cancelled'
             ORDER BY c.occurred_at DESC LIMIT 1) AS cancelled_by
      FROM r
      JOIN appointments ap ON ap.doctor_id = $1 AND ap.starts_at >= r.lo AND ap.starts_at < r.hi
      JOIN appointment_types t ON t.id = ap.appointment_type_id
  )`;

const int = (v: string | number | null) => Number(v ?? 0);
const avg = (v: string | null) => (v === null ? null : Math.round(Number(v) * 10) / 10);

export class StatsRepository {
  constructor(private readonly pool: Pool) {}

  async timezone(doctorId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ timezone: string }>(`SELECT timezone FROM doctors WHERE id = $1`, [doctorId]);
    return rows[0]?.timezone ?? null;
  }

  async summary(doctorId: string, from: string, to: string): Promise<StatsSummaryDto> {
    const { rows } = await this.pool.query(
      `WITH ${PERIOD},
       s AS (
         SELECT count(*) AS slots,
                count(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM appointments x WHERE x.slot_id = sl.id AND x.status <> 'cancelled')) AS booked
           FROM r JOIN slots sl ON sl.doctor_id = $1 AND sl.status = 'open' AND sl.starts_at >= r.lo AND sl.starts_at < r.hi
       ),
       firsts AS (
         SELECT min(starts_at) AS first FROM appointments
          WHERE doctor_id = $1 AND status = 'completed' GROUP BY patient_id
       )
       SELECT count(*) AS total,
              count(*) FILTER (WHERE status = 'completed') AS completed,
              count(*) FILTER (WHERE status = 'cancelled' AND cancelled_by = 'patient') AS "cancelledByPatient",
              count(*) FILTER (WHERE status = 'cancelled' AND cancelled_by IS DISTINCT FROM 'patient') AS "cancelledByPractice",
              count(*) FILTER (WHERE status = 'cancelled' AND cancelled_at > starts_at - interval '24 hours') AS "lateCancellations",
              count(*) FILTER (WHERE status = 'no_show') AS "noShow",
              count(*) FILTER (WHERE status IN ('scheduled', 'confirmed', 'checked_in', 'in_consultation')) AS pending,
              count(*) FILTER (WHERE is_walk_in) AS "walkIns",
              count(*) FILTER (WHERE NOT is_walk_in AND source = 'mobile') AS "bookedFromApp",
              count(*) FILTER (WHERE NOT is_walk_in AND source = 'desk') AS "bookedAtDesk",
              count(*) FILTER (WHERE NOT is_walk_in AND source = 'phone') AS "bookedByPhone",
              COALESCE(sum(price) FILTER (WHERE status = 'completed'), 0) AS "estimatedRevenueCents",
              count(DISTINCT patient_id) FILTER (WHERE status = 'completed') AS "patientsSeen",
              (SELECT count(*) FROM firsts, r WHERE first >= r.lo AND first < r.hi) AS "newPatients",
              avg(GREATEST(0, extract(epoch FROM consultation_started_at
                    - GREATEST(checked_in_at, CASE WHEN is_walk_in THEN checked_in_at ELSE starts_at END)) / 60))
                FILTER (WHERE consultation_started_at IS NOT NULL) AS "avgWaitMinutes",
              avg(extract(epoch FROM completed_at - consultation_started_at) / 60)
                FILTER (WHERE status = 'completed') AS "avgConsultationMinutes",
              (SELECT slots FROM s) AS slots,
              (SELECT booked FROM s) AS "bookedSlots"
         FROM a`,
      [doctorId, from, to],
    );
    const row = rows[0];
    return {
      total: int(row.total),
      completed: int(row.completed),
      cancelledByPatient: int(row.cancelledByPatient),
      cancelledByPractice: int(row.cancelledByPractice),
      lateCancellations: int(row.lateCancellations),
      noShow: int(row.noShow),
      pending: int(row.pending),
      walkIns: int(row.walkIns),
      bookedFromApp: int(row.bookedFromApp),
      bookedAtDesk: int(row.bookedAtDesk),
      bookedByPhone: int(row.bookedByPhone),
      estimatedRevenueCents: int(row.estimatedRevenueCents),
      patientsSeen: int(row.patientsSeen),
      newPatients: int(row.newPatients),
      avgWaitMinutes: avg(row.avgWaitMinutes),
      avgConsultationMinutes: avg(row.avgConsultationMinutes),
      slots: int(row.slots),
      bookedSlots: int(row.bookedSlots),
    };
  }

  async days(doctorId: string, from: string, to: string): Promise<StatsDayDto[]> {
    const { rows } = await this.pool.query(
      `WITH ${PERIOD}
       SELECT to_char(local_start, 'YYYY-MM-DD') AS date, count(*) AS total,
              count(*) FILTER (WHERE status = 'completed') AS completed,
              count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
              count(*) FILTER (WHERE status = 'no_show') AS "noShow"
         FROM a GROUP BY 1 ORDER BY 1`,
      [doctorId, from, to],
    );
    return rows.map((r) => ({ date: r.date, total: int(r.total), completed: int(r.completed), cancelled: int(r.cancelled), noShow: int(r.noShow) }));
  }

  /** Soins réalisés, du plus fréquent au moins fréquent (20 au plus). */
  async cares(doctorId: string, from: string, to: string): Promise<StatsCareDto[]> {
    const { rows } = await this.pool.query(
      `WITH ${PERIOD}
       SELECT appointment_type_id AS "appointmentTypeId", label, count(*) AS completed, COALESCE(sum(price), 0) AS "revenueCents"
         FROM a WHERE status = 'completed'
        GROUP BY 1, 2 ORDER BY completed DESC, label LIMIT 20`,
      [doctorId, from, to],
    );
    return rows.map((r) => ({ appointmentTypeId: r.appointmentTypeId, label: r.label, completed: int(r.completed), revenueCents: int(r.revenueCents) }));
  }

  /** Patients effectivement reçus (ou en cours), par jour de semaine et heure locale. */
  async hours(doctorId: string, from: string, to: string): Promise<StatsHourDto[]> {
    const { rows } = await this.pool.query(
      `WITH ${PERIOD}
       SELECT extract(isodow FROM local_start)::int AS weekday, extract(hour FROM local_start)::int AS hour, count(*) AS count
         FROM a WHERE status IN ('checked_in', 'in_consultation', 'completed')
        GROUP BY 1, 2 ORDER BY 1, 2`,
      [doctorId, from, to],
    );
    return rows.map((r) => ({ weekday: r.weekday, hour: r.hour, count: int(r.count) }));
  }

  /** Patients suivis par ce médecin et, parmi eux, ceux qui ont l'application (leur compte ou celui d'un proche). */
  async appAdoption(doctorId: string): Promise<{ patients: number; withApp: number }> {
    const { rows } = await this.pool.query(
      `SELECT count(*) AS patients,
              count(*) FILTER (WHERE
                EXISTS (SELECT 1 FROM users u WHERE u.patient_id = p.id AND u.is_active)
                OR EXISTS (SELECT 1 FROM patient_guardians g JOIN users u ON u.id = g.user_id AND u.is_active
                            WHERE g.patient_id = p.id)) AS "withApp"
         FROM patients p
        WHERE p.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM appointments x WHERE x.patient_id = p.id AND x.doctor_id = $1)`,
      [doctorId],
    );
    return { patients: int(rows[0].patients), withApp: int(rows[0].withApp) };
  }
}
