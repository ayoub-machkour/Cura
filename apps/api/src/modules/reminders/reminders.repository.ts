/**
 * Rappels de RDV. SQL uniquement.
 */
import type { Pool } from 'pg';
import type { AppointmentStatus, Locale, PatientCoverageValue } from '@cura/shared';
import type { Db } from '../../infra/db/transaction';
import type { DeliverableToken } from '../push/push.repository';

export type ReminderKind = 'day_before' | 'two_hours_before';
export type SkipReason = 'no_recipient' | 'appointment_inactive' | 'too_late';

/** Décalage de chaque rappel par rapport au début du RDV. */
export const REMINDER_OFFSETS_MS: Record<ReminderKind, number> = {
  day_before: 24 * 3_600_000,
  two_hours_before: 2 * 3_600_000,
};

export interface ClaimedReminder {
  id: string;
  appointmentId: string;
  kind: ReminderKind;
  attempts: number;
}

export interface ReminderContext {
  appointmentId: string;
  status: AppointmentStatus;
  startsAt: Date;
  patientFirstName: string;
  patientLastName: string;
  doctorLastName: string;
  timezone: string;
  serviceLabel: string;
  /** Adresse du cabinet (« adresse, ville ») si le médecin l'a renseignée. */
  cabinetAddress: string | null;
  /** Couverture du patient : rappel d'apporter sa carte et sa feuille de soins. */
  coverage: PatientCoverageValue | null;
  /** Position exacte du cabinet (lien d'itinéraire), si renseignée. */
  cabinetLocation: { latitude: number; longitude: number } | null;
  /** Destinataires, chacun avec sa langue (celle de son compte ; email du dossier : celle du patient). */
  emails: { email: string; locale: Locale }[];
  /** Appareils actifs des comptes concernés (patient et proches gestionnaires), avec la langue du compte. */
  pushTokens: (DeliverableToken & { locale: Locale })[];
}

export interface ReminderRecord {
  id: string;
  kind: ReminderKind;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'skipped';
  dueAt: Date;
  sentAt: Date | null;
  attempts: number;
  emailRecipients: number | null;
  pushRecipients: number | null;
  skipReason: SkipReason | null;
}

/** Destinataires distincts par RDV : borne de sécurité (compte, proches, email du dossier). */
const MAX_RECIPIENTS = 5;
/** Appareils par RDV : patient et proches, jusqu'à 10 appareils chacun, borné. */
const MAX_PUSH_TOKENS = 20;

export class RemindersRepository {
  constructor(private readonly pool: Pool) {}

  /** Planifie J-1 et H-2, uniquement ceux encore dans le futur (réservation tardive). */
  async schedule(appointmentId: string, startsAt: Date, now: Date, db: Db): Promise<number> {
    const due = (Object.entries(REMINDER_OFFSETS_MS) as [ReminderKind, number][])
      .map(([kind, offset]) => ({ kind, dueAt: new Date(startsAt.getTime() - offset) }))
      .filter((r) => r.dueAt > now);
    if (due.length === 0) return 0;
    const { rowCount } = await db.query(
      `INSERT INTO appointment_reminders (appointment_id, kind, due_at)
       SELECT $1, k, d FROM unnest($2::reminder_kind[], $3::timestamptz[]) AS t(k, d)
       ON CONFLICT (appointment_id, kind) DO NOTHING`,
      [appointmentId, due.map((r) => r.kind), due.map((r) => r.dueAt)],
    );
    return rowCount ?? 0;
  }

  async cancelPending(appointmentId: string, db: Db): Promise<void> {
    await db.query(
      `UPDATE appointment_reminders SET status = 'cancelled' WHERE appointment_id = $1 AND status = 'pending'`,
      [appointmentId],
    );
  }

  /**
   * Réserve un lot : rappels dus, et rappels « en cours d'envoi » dont le bail a expiré
   * (worker arrêté en plein envoi). SKIP LOCKED : plusieurs workers, aucun doublon concurrent.
   */
  async claimDue(now: Date, leaseUntil: Date, limit: number): Promise<ClaimedReminder[]> {
    const { rows } = await this.pool.query<ClaimedReminder>(
      `UPDATE appointment_reminders r
          SET status = 'sending', lease_until = $2
         FROM (
           SELECT id FROM appointment_reminders
            WHERE (status = 'pending' AND due_at <= $1)
               OR (status = 'sending' AND lease_until <= $1)
            ORDER BY due_at
            LIMIT $3
              FOR UPDATE SKIP LOCKED
         ) picked
        WHERE r.id = picked.id
        RETURNING r.id, r.appointment_id AS "appointmentId", r.kind, r.attempts`,
      [now, leaseUntil, limit],
    );
    return rows;
  }

  /** Données nécessaires à l'email, et destinataires : compte du patient, proches gestionnaires, email du dossier. */
  async loadContext(appointmentId: string): Promise<ReminderContext | null> {
    type Row = Omit<ReminderContext, 'emails' | 'pushTokens' | 'cabinetLocation'> & { patientId: string; latitude: number | null; longitude: number | null };
    const { rows } = await this.pool.query<Row>(
      `SELECT a.id AS "appointmentId", a.status, a.starts_at AS "startsAt", a.patient_id AS "patientId",
              p.first_name AS "patientFirstName", p.last_name AS "patientLastName", p.coverage,
              d.last_name AS "doctorLastName", d.timezone, t.label AS "serviceLabel",
              CASE WHEN dp.cabinet_address IS NULL THEN NULL
                   ELSE concat_ws(', ', dp.cabinet_address, dp.cabinet_city) END AS "cabinetAddress",
              dp.latitude::float8 AS latitude, dp.longitude::float8 AS longitude
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN doctors d ON d.id = a.doctor_id
         JOIN appointment_types t ON t.id = a.appointment_type_id
         LEFT JOIN doctor_profiles dp ON dp.doctor_id = a.doctor_id
        WHERE a.id = $1`,
      [appointmentId],
    );
    const row = rows[0];
    if (!row) return null;
    // Une adresse présente deux fois (compte et dossier) garde la langue de son compte.
    const { rows: emails } = await this.pool.query<{ email: string; locale: Locale }>(
      `SELECT DISTINCT ON (email) email, locale FROM (
         SELECT lower(u.email::text) AS email, u.locale, 0 AS rank FROM users u WHERE u.patient_id = $1 AND u.is_active
         UNION ALL
         SELECT lower(u.email::text), u.locale, 0 FROM patient_guardians g JOIN users u ON u.id = g.user_id WHERE g.patient_id = $1 AND u.is_active
         UNION ALL
         SELECT lower(p.email::text),
                COALESCE((SELECT u.locale FROM users u WHERE u.patient_id = p.id AND u.is_active LIMIT 1), 'fr'), 1
           FROM patients p WHERE p.id = $1 AND p.email IS NOT NULL
       ) e
       ORDER BY email, rank
       LIMIT ${MAX_RECIPIENTS}`,
      [row.patientId],
    );
    const { rows: pushTokens } = await this.pool.query<DeliverableToken & { locale: Locale }>(
      `SELECT t.id, t.token, u.locale
         FROM push_tokens t
         JOIN users u ON u.id = t.user_id AND u.is_active
        WHERE t.disabled_at IS NULL
          AND (u.patient_id = $1 OR u.id IN (SELECT g.user_id FROM patient_guardians g WHERE g.patient_id = $1))
        ORDER BY t.last_seen_at DESC
        LIMIT ${MAX_PUSH_TOKENS}`,
      [row.patientId],
    );
    const { patientId: _p, latitude, longitude, ...context } = row;
    const cabinetLocation = latitude !== null && longitude !== null ? { latitude, longitude } : null;
    return { ...context, cabinetLocation, emails, pushTokens };
  }

  async markSent(id: string, delivered: { email: number; push: number }): Promise<void> {
    await this.pool.query(
      `UPDATE appointment_reminders
          SET status = 'sent', sent_at = now(), lease_until = NULL, email_recipients = $2, push_recipients = $3,
              attempts = attempts + 1, last_error = NULL
        WHERE id = $1`,
      [id, delivered.email, delivered.push],
    );
  }

  async markSkipped(id: string, reason: SkipReason): Promise<void> {
    await this.pool.query(
      `UPDATE appointment_reminders SET status = 'skipped', skip_reason = $2, lease_until = NULL WHERE id = $1`,
      [id, reason],
    );
  }

  /** Échec d'envoi : nouvelle tentative plus tard, ou abandon définitif. */
  async markFailedAttempt(id: string, error: string, retryAt: Date | null): Promise<void> {
    await this.pool.query(
      `UPDATE appointment_reminders
          SET attempts = attempts + 1, last_error = $2, lease_until = NULL,
              status = CASE WHEN $3::timestamptz IS NULL THEN 'failed'::reminder_status ELSE 'pending'::reminder_status END,
              due_at = COALESCE($3::timestamptz, due_at)
        WHERE id = $1`,
      [id, error.slice(0, 500), retryAt],
    );
  }

  /** Au plus deux rappels par RDV : liste bornée. */
  async listForAppointment(appointmentId: string): Promise<ReminderRecord[]> {
    const { rows } = await this.pool.query<ReminderRecord>(
      `SELECT id, kind, status, due_at AS "dueAt", sent_at AS "sentAt", attempts,
              email_recipients AS "emailRecipients", push_recipients AS "pushRecipients", skip_reason AS "skipReason"
         FROM appointment_reminders WHERE appointment_id = $1 ORDER BY due_at LIMIT 2`,
      [appointmentId],
    );
    return rows;
  }
}
