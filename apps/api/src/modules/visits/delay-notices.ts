/**
 * Un merci pour leur patience quand le médecin a du retard, sur le téléphone des patients du jour qui attendent (salle d'attente, et
 * rendez-vous des prochaines heures). Rien n'est jamais dit de la consultation en cours.
 *  1. Automatique, consultation trop longue : 15 minutes au-delà de sa durée prévue.
 *  2. Automatique, médecin en retard : des patients attendent, l'heure du premier rendez-vous est passée
 *     de 15 minutes, et le médecin n'a encore commencé aucune consultation aujourd'hui.
 *  3. Annoncé par le cabinet (« environ 30 minutes de retard ») : tous les patients du jour encore
 *     attendus ; ceux sans l'application sont listés pour être appelés. L'annonce reste affichée
 *     (heures de passage décalées) jusqu'à ce que le cabinet indique le retard rattrapé, ou une
 *     nouvelle annonce, ou le lendemain.
 * Les envois automatiques ne préviennent jamais deux fois le même rendez-vous.
 */
import type { DelayAnnouncementDto, PatientToCall, TodayDelayDto } from '@cura/shared';
import type { Pool, PoolClient } from 'pg';
import type { Clock } from '../../common/clock';
import { BusinessRuleError, NotFoundError } from '../../common/errors';
import type { AuthPrincipal } from '../../common/security/tokens';
import type { AppLogger } from '../../infra/logger';
import { expectedAt, type VisitNotifier } from '../reminders/visit-push';

export const OVERRUN_MINUTES = 15;
export const LATE_START_MINUTES = 15;
export const DELAY_HORIZON_MINUTES = 120;
/** Deux annonces trop rapprochées : sûrement un double clic. */
const ANNOUNCE_COOLDOWN_MINUTES = 5;

interface Deps {
  pool: Pool;
  clock: Clock;
  notifier: Pick<VisitNotifier, 'notify'>;
  logger: AppLogger;
  config: { sweepIntervalMs: number };
}

/** Rendez-vous du jour de ce médecin, encore attendus (salle d'attente, ou à venir), dans son fuseau. */
const WAITING_TODAY = `
  r.doctor_id = $2
  AND (r.status = 'checked_in'
       OR (r.status IN ('scheduled', 'confirmed')
           AND r.starts_at > $1::timestamptz - interval '30 minutes'
           AND (r.starts_at AT TIME ZONE d.timezone)::date = ($1::timestamptz AT TIME ZONE d.timezone)::date))`;

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export class DelayNotices {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;

  constructor(private readonly deps: Deps) {}

  /** Envois automatiques ; chaque rendez-vous est marqué avant l'envoi (jamais deux fois). Public pour les tests. */
  async sweep(): Promise<number> {
    const { pool, clock, notifier, logger } = this.deps;
    const now = clock.now();
    const { overrun, late } = await inTransaction(pool, async (client) => {
      const overrun: string[] = [];
      const late: string[] = [];
      // 1. Consultations trop longues (une seule fois chacune).
      const { rows: overruns } = await client.query<{ id: string; doctorId: string }>(
        `UPDATE appointments
            SET overrun_notice_at = $1
          WHERE status = 'in_consultation'
            AND overrun_notice_at IS NULL
            AND consultation_started_at + (ends_at - starts_at) + make_interval(mins => $2) <= $1
        RETURNING id, doctor_id AS "doctorId"`,
        [now, OVERRUN_MINUTES],
      );
      for (const o of overruns) overrun.push(...(await this.markWaiting(client, now, o.doctorId, o.id, DELAY_HORIZON_MINUTES)));

      // 2. Médecin pas encore là : un patient attend depuis l'heure de son rendez-vous + 15 minutes, et
      //    aucune consultation n'a commencé aujourd'hui chez ce médecin.
      const { rows: lateDoctors } = await client.query<{ doctorId: string }>(
        `SELECT DISTINCT r.doctor_id AS "doctorId"
           FROM appointments r JOIN doctors d ON d.id = r.doctor_id
          WHERE r.status = 'checked_in'
            AND NOT r.is_walk_in
            AND r.starts_at + make_interval(mins => $2) <= $1
            AND (r.starts_at AT TIME ZONE d.timezone)::date = ($1::timestamptz AT TIME ZONE d.timezone)::date
            AND NOT EXISTS (
              SELECT 1 FROM appointments c
               WHERE c.doctor_id = r.doctor_id
                 AND c.consultation_started_at IS NOT NULL
                 AND (c.consultation_started_at AT TIME ZONE d.timezone)::date = ($1::timestamptz AT TIME ZONE d.timezone)::date)`,
        [now, LATE_START_MINUTES],
      );
      for (const l of lateDoctors) {
        // Même verrou que l'annonce du cabinet : jamais le message automatique ET l'annonce au même instant.
        // Une annonce des 2 dernières heures (plus précise, avec l'heure) remplace le message automatique.
        await client.query(`SELECT 1 FROM doctors WHERE id = $1 FOR UPDATE`, [l.doctorId]);
        const { rows: announced } = await client.query(
          `SELECT 1 FROM delay_announcements WHERE doctor_id = $1 AND sent_at > $2::timestamptz - make_interval(mins => $3)`,
          [l.doctorId, now, DELAY_HORIZON_MINUTES],
        );
        if (announced.length > 0) continue;
        late.push(...(await this.markWaiting(client, now, l.doctorId, null, DELAY_HORIZON_MINUTES)));
      }
      return { overrun, late };
    });
    if (overrun.length + late.length > 0) {
      logger.info({ event: 'visit.delay_notice', overrun: overrun.length, late: late.length }, 'delay notice');
    }
    // Hors transaction : un envoi lent ou en échec ne bloque rien (le notifieur ne lève jamais).
    for (const id of overrun) await notifier.notify(id, 'delayed');
    for (const id of late) await notifier.notify(id, 'late');
    return overrun.length + late.length;
  }

  /** Marque les rendez-vous attendus pas encore prévenus (horizon en minutes, ou toute la journée si null). */
  private async markWaiting(client: PoolClient, now: Date, doctorId: string, exceptId: string | null, horizon: number | null): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE appointments r
          SET delay_notice_at = $1::timestamptz
         FROM doctors d
        WHERE d.id = r.doctor_id
          AND ${WAITING_TODAY}
          AND r.id IS DISTINCT FROM $3::uuid
          AND r.delay_notice_at IS NULL
          AND ($4::int IS NULL OR r.status = 'checked_in' OR r.starts_at <= $1::timestamptz + make_interval(mins => $4::int))
      RETURNING r.id`,
      [now, doctorId, exceptId, horizon],
    );
    return rows.map((r) => r.id);
  }

  /**
   * Retard annoncé par le cabinet : tous les patients du jour encore attendus sont prévenus, avec la
   * durée. Ceux qui n'ont pas l'application (ou pas de notifications) sont listés pour être appelés.
   */
  async announce(doctorId: string, minutes: number, principal: AuthPrincipal): Promise<DelayAnnouncementDto> {
    const { pool, clock, notifier, logger } = this.deps;
    const now = clock.now();
    const { recipients, toCall } = await inTransaction(pool, async (client) => {
      const { rows: doctor } = await client.query(`SELECT 1 FROM doctors WHERE id = $1 AND is_active FOR UPDATE`, [doctorId]);
      if (doctor.length === 0) throw new NotFoundError('Médecin');
      const { rows: recent } = await client.query(
        `SELECT 1 FROM delay_announcements WHERE doctor_id = $1 AND sent_at > $2::timestamptz - make_interval(mins => $3)`,
        [doctorId, now, ANNOUNCE_COOLDOWN_MINUTES],
      );
      if (recent.length > 0) {
        throw new BusinessRuleError('DELAY_RECENTLY_ANNOUNCED', `Un retard vient d’être annoncé : attendez ${ANNOUNCE_COOLDOWN_MINUTES} minutes avant d’en annoncer un autre.`);
      }
      // La nouvelle annonce remplace la précédente (durée mise à jour).
      await client.query(
        `UPDATE delay_announcements SET ended_at = $2, ended_by = $3 WHERE doctor_id = $1 AND ended_at IS NULL`,
        [doctorId, now, principal.sub],
      );
      const { rows } = await client.query<{ id: string; hasApp: boolean; firstName: string; lastName: string; phone: string | null; startsAt: Date }>(
        `UPDATE appointments r
            SET delay_notice_at = $1::timestamptz
           FROM doctors d, patients p
          WHERE d.id = r.doctor_id AND p.id = r.patient_id
            AND ${WAITING_TODAY}
        RETURNING r.id, p.first_name AS "firstName", p.last_name AS "lastName", p.phone, r.starts_at AS "startsAt",
                  EXISTS (
                    SELECT 1 FROM push_tokens t JOIN users u ON u.id = t.user_id AND u.is_active
                     WHERE t.disabled_at IS NULL
                       AND (u.patient_id = r.patient_id
                            OR u.id IN (SELECT g.user_id FROM patient_guardians g WHERE g.patient_id = r.patient_id))
                  ) AS "hasApp"`,
        [now, doctorId],
      );
      const withApp = rows.filter((r) => r.hasApp);
      await client.query(
        `INSERT INTO delay_announcements (doctor_id, minutes, notified, sent_by, sent_at) VALUES ($1, $2, $3, $4, $5)`,
        [doctorId, minutes, withApp.length, principal.sub, now],
      );
      const toCall: PatientToCall[] = rows
        .filter((r) => !r.hasApp)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
        .map((r) => ({
          firstName: r.firstName,
          lastName: r.lastName,
          phone: r.phone,
          startsAt: r.startsAt.toISOString(),
          expectedAt: expectedAt(r.startsAt, minutes, now).toISOString(),
        }));
      return { recipients: withApp.map((r) => r.id), toCall };
    });
    logger.info({ event: 'visit.delay_announced', doctorId, minutes, notified: recipients.length, toCall: toCall.length, actorId: principal.sub }, 'delay announced');
    for (const id of recipients) await notifier.notify(id, 'announced_delay', { minutes, now });
    return { minutes, sentAt: now.toISOString(), notified: recipients.length, toCall };
  }

  /**
   * Le retard est rattrapé : l'annonce disparaît de la file d'attente sur tous les postes et les
   * heures prévues ne sont plus décalées. Aucun nouveau message aux patients. Sans annonce en
   * cours : rien à faire (deux postes peuvent cliquer en même temps).
   */
  async end(doctorId: string, principal: AuthPrincipal): Promise<void> {
    const { rowCount } = await this.deps.pool.query(
      `UPDATE delay_announcements SET ended_at = GREATEST($2::timestamptz, sent_at), ended_by = $3 WHERE doctor_id = $1 AND ended_at IS NULL`,
      [doctorId, this.deps.clock.now(), principal.sub],
    );
    if ((rowCount ?? 0) > 0) this.deps.logger.info({ event: 'visit.delay_ended', doctorId, actorId: principal.sub }, 'delay ended');
  }

  /** Retard annoncé aujourd'hui et pas encore rattrapé (affiché sur la file d'attente). */
  async today(doctorId: string): Promise<TodayDelayDto> {
    const { rows } = await this.deps.pool.query<{ minutes: number; sentAt: Date; notified: number }>(
      `SELECT a.minutes, a.sent_at AS "sentAt", a.notified
         FROM delay_announcements a JOIN doctors d ON d.id = a.doctor_id
        WHERE a.doctor_id = $1
          AND a.ended_at IS NULL
          AND (a.sent_at AT TIME ZONE d.timezone)::date = ($2::timestamptz AT TIME ZONE d.timezone)::date
        ORDER BY a.sent_at DESC LIMIT 1`,
      [doctorId, this.deps.clock.now()],
    );
    const last = rows[0];
    return { last: last ? { minutes: last.minutes, sentAt: last.sentAt.toISOString(), notified: last.notified } : null };
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((err: unknown) => this.deps.logger.error({ err }, 'delay notice sweep failed'))
        .finally(() => (this.running = undefined));
    }, this.deps.config.sweepIntervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }
}
